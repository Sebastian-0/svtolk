import type { Locale } from "./i18n";
import type { ThumbnailMode } from "./looks/look";

export interface Settings {
  serverUrl: string;
  language: string;
  subtitlesOn: boolean;
  look: string;
  /** Unset means the look's own default. */
  thumbnails?: ThumbnailMode;
  /** Set on its own, separately from the subtitle language; English when unset. */
  menuLanguage?: Locale;
  /** When the settings were last changed on any device, to tell the newer copy when syncing. */
  changedAt?: number;
}

const KEY = "svt-tv-settings";

export class SettingsStore {
  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null,
    private readonly defaults: Settings,
  ) {}

  load(): Settings {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) return { ...this.defaults, ...(JSON.parse(raw) as Partial<Settings>) };
    } catch {
      // Unreadable storage; fall back to defaults.
    }
    return { ...this.defaults };
  }

  save(settings: Settings): void {
    try {
      this.storage?.setItem(KEY, JSON.stringify(settings));
    } catch {
      // Storage full or blocked; settings last until the app closes.
    }
  }
}

/**
 * When the app is served by the Pi (browser testing), the Pi is its own origin.
 * Installed on the TV it runs from local files, and uses the address it was built
 * with (PI_ADDRESS), if any, until one is saved in Settings.
 */
export function defaultServerUrl(location: Pick<Location, "protocol" | "origin">, builtIn = ""): string {
  if (location.protocol.startsWith("http")) return location.origin;
  try {
    return normalizeServerUrl(builtIn);
  } catch {
    return "";
  }
}

export function normalizeServerUrl(input: string): string {
  let value = input.trim().replace(/\/+$/, "");
  if (!value) return "";
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  const url = new URL(value);
  if (!/^https?:\/\/[^/]+:\d+/i.test(value)) url.port = "8000";
  return url.origin;
}
