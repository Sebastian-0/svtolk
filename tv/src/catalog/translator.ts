import type { ApiClient } from "../api/client";
import type { Timers } from "../subtitles/loader";

const BATCH_DELAY_MS = 30;
const POLL_MS = 2500;
/** Gives up on texts the Pi is still working on after about three minutes. */
const MAX_POLLS = 72;
const MAX_TEXTS_PER_REQUEST = 1000;
/** Just past the Pi's wait before it retries a failed text. */
const RETRY_MS = 310_000;

type Listener = (translation: string) => void;

const browserTimers: Timers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

/** SVT's own text, translated by the Pi: shown in Swedish first, swapped when ready. Null language: off. */
export class CatalogTranslator {
  private readonly done = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();
  /** Texts asked for and not yet answered, in the order they were asked for. */
  private readonly wanted = new Set<string>();
  private readonly attempts = new Map<string, number>();
  /** Texts the Pi gave up on for now, asked for once more after RETRY_MS. */
  private readonly later = new Set<string>();
  private readonly retried = new Set<string>();
  private timer: unknown = null;
  private laterTimer: unknown = null;

  constructor(
    private readonly api: () => Pick<ApiClient, "translateCatalog">,
    readonly language: string | null,
    private readonly timers: Timers = browserTimers,
  ) {}

  /** The translation, if it is known and differs from the Swedish. */
  get(source: string): string | undefined {
    const translation = this.done.get(source);
    return translation && translation !== source ? translation : undefined;
  }

  /** Calls back once with the translation, unless it is the same as the Swedish. */
  whenTranslated(source: string, listener: Listener): void {
    if (!this.language || !source.trim()) return;
    if (this.done.has(source)) {
      const translation = this.get(source);
      if (translation) listener(translation);
      return;
    }
    this.listeners.set(source, [...(this.listeners.get(source) ?? []), listener]);
    this.want([source]);
  }

  /** Shows `source` in `element` now, and its translation once it arrives. */
  bind(element: HTMLElement, source: string): void {
    element.textContent = this.get(source) ?? source;
    this.whenTranslated(source, (translation) => (element.textContent = translation));
  }

  /** Asks for texts likely to be needed soon, without waiting for them. */
  prefetch(sources: string[]): void {
    if (this.language) this.want(sources.filter((s) => s.trim() && !this.done.has(s)));
  }

  private want(sources: string[]): void {
    for (const source of sources) this.wanted.add(source);
    if (this.timer === null && this.wanted.size > 0) this.schedule(BATCH_DELAY_MS);
  }

  private schedule(ms: number): void {
    this.timer = this.timers.setTimeout(() => void this.ask(), ms);
  }

  private async ask(): Promise<void> {
    const language = this.language;
    const texts = [...this.wanted].slice(0, MAX_TEXTS_PER_REQUEST);
    if (!language || texts.length === 0) {
      this.timer = null;
      return;
    }
    let stillWorking = true;
    try {
      const result = await this.api().translateCatalog(language, texts);
      for (const [source, translation] of Object.entries(result.translations)) this.deliver(source, translation);
      stillWorking = !result.error && result.pending > 0;
    } catch {
      // The Pi is unreachable for now; ask again later.
    }
    for (const text of texts) {
      if (!this.wanted.has(text)) continue;
      const attempts = (this.attempts.get(text) ?? 0) + 1;
      this.attempts.set(text, attempts);
      if (attempts >= MAX_POLLS || (!stillWorking && this.retried.has(text))) this.forget(text);
      else if (!stillWorking) this.retryLater(text);
    }
    if (this.wanted.size === 0) {
      this.timer = null;
      return;
    }
    const sent = new Set(texts);
    const fresh = [...this.wanted].some((text) => !sent.has(text));
    this.schedule(fresh || !stillWorking ? BATCH_DELAY_MS : POLL_MS);
  }

  private retryLater(text: string): void {
    this.wanted.delete(text);
    this.attempts.delete(text);
    this.retried.add(text);
    this.later.add(text);
    if (this.laterTimer !== null) return;
    this.laterTimer = this.timers.setTimeout(() => {
      this.laterTimer = null;
      const texts = [...this.later];
      this.later.clear();
      this.want(texts);
    }, RETRY_MS);
  }

  private deliver(source: string, translation: string): void {
    this.done.set(source, translation);
    this.wanted.delete(source);
    this.attempts.delete(source);
    this.later.delete(source);
    const listeners = this.listeners.get(source) ?? [];
    this.listeners.delete(source);
    if (translation !== source) for (const listener of listeners) listener(translation);
  }

  /** Stops waiting for a text the Pi won't translate now. */
  private forget(source: string): void {
    this.wanted.delete(source);
    this.listeners.delete(source);
    this.attempts.delete(source);
  }
}
