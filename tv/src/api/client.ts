import { t } from "../i18n";
import type {
  CatalogTranslations,
  Category,
  Details,
  Item,
  Playback,
  ProfileState,
  Row,
  ServerConfig,
  SubtitleStatus,
} from "./types";

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 20_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The response's JSON, when there was one. */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Talks to the svtsubs backend on the Raspberry Pi. */
export class ApiClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly timeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    try {
      response = await this.fetchFn(this.baseUrl + path, { ...init, signal: abort.signal });
    } catch (e) {
      throw new ApiError(
        abort.signal.aborted
          ? t("serverTimeout", { url: this.baseUrl })
          : t("serverUnreachable", { url: this.baseUrl }),
        0,
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      let detail = response.statusText || `HTTP ${response.status}`;
      let body: unknown;
      try {
        body = await response.json();
        const message = (body as { detail?: unknown } | null)?.detail;
        if (typeof message === "string") detail = message;
      } catch {
        // Not JSON; keep the status text.
      }
      throw new ApiError(detail, response.status, body);
    }
    return (await response.json()) as T;
  }

  config(): Promise<ServerConfig> {
    return this.request("/api/config");
  }

  start(): Promise<Row[]> {
    return this.request("/api/catalog/start");
  }

  categories(): Promise<Category[]> {
    return this.request("/api/catalog/categories");
  }

  category(id: string): Promise<Row[]> {
    return this.request(`/api/catalog/categories/${encodeURIComponent(id)}`);
  }

  search(query: string): Promise<Item[]> {
    return this.request(`/api/catalog/search?q=${encodeURIComponent(query)}`);
  }

  details(path: string): Promise<Details> {
    return this.request(`/api/catalog/details?path=${encodeURIComponent(path)}`);
  }

  /** Ready translations of SVT's texts; the Pi queues the rest. */
  translateCatalog(language: string, texts: string[]): Promise<CatalogTranslations> {
    return this.request("/api/catalog/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, texts }),
    });
  }

  profileState(profile: string): Promise<ProfileState> {
    return this.request(`/api/profiles/${encodeURIComponent(profile)}/state`);
  }

  profileRevision(profile: string): Promise<{ revision: number }> {
    return this.request(`/api/profiles/${encodeURIComponent(profile)}/revision`);
  }

  /** Fails with status 409, and the current state as its body, when `base` is no longer the latest revision. */
  saveProfileState(profile: string, base: number, state: object): Promise<ProfileState> {
    return this.request(`/api/profiles/${encodeURIComponent(profile)}/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base, state }),
    });
  }

  playback(videoId: string): Promise<Playback> {
    return this.request(`/api/playback/${encodeURIComponent(videoId)}`);
  }

  startSubtitles(videoId: string, language: string): Promise<SubtitleStatus> {
    return this.request(this.subtitlePath(videoId, language), { method: "POST" });
  }

  subtitleStatus(videoId: string, language: string): Promise<SubtitleStatus> {
    return this.request(this.subtitlePath(videoId, language));
  }

  /** A blockified copy of an SVT image, made by the Pi. */
  thumbnailUrl(src: string, style: "pixel" | "teletext"): string {
    return `${this.baseUrl}/api/thumbnail?style=${style}&src=${encodeURIComponent(src)}`;
  }

  private subtitlePath(videoId: string, language: string): string {
    return `/api/subtitles/${encodeURIComponent(videoId)}/${encodeURIComponent(language)}`;
  }
}
