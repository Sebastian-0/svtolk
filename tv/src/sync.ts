import { ApiError, type ApiClient } from "./api/client";
import type { ProfileState } from "./api/types";
import type { HistoryState, WatchHistory } from "./history";
import type { Settings } from "./settings";

/** The only profile until there is a way to pick one. */
export const PROFILE = "default";
const SAVE_AFTER_MS = 2000;
const RETRY_AFTER_MS = 30_000;
const MAX_CONFLICTS = 3;
const CHECK_EVERY_MS = 10_000;

/** The settings that follow the profile; the Pi's address stays with the device. */
type SyncedSettings = Omit<Settings, "serverUrl">;

interface ProfileDocument {
  history: HistoryState;
  settings: SyncedSettings;
}

/** JSON with sorted keys, so two copies can be compared. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

function isProfileState(value: unknown): value is ProfileState {
  return typeof (value as ProfileState | null)?.revision === "number";
}

/** Keeps the watch history and settings on the Pi too, merging each copy into the other. */
export class ProfileSync {
  private revision = 0;
  private timer: number | undefined;
  private saving = false;
  private again = false;
  private merging = false;
  private checking = false;
  private loading = false;
  private watching: (() => void) | null = null;

  constructor(
    private readonly api: () => ApiClient,
    private readonly history: WatchHistory,
    private readonly settings: () => Settings,
    /** Saves settings taken from the Pi on the device, without counting it as a change. */
    private readonly applySettings: (settings: Settings) => void,
    private readonly profile = PROFILE,
    private readonly delayMs = SAVE_AFTER_MS,
  ) {
    history.onChange(() => this.changed());
  }

  /**
   * Merges in the Pi's copy, and saves back what only this device had.
   * `settingsFromPi` takes the Pi's settings even if this device's are newer,
   * as after the first-run setup, whose choices are mostly defaults.
   */
  async load(settingsFromPi = false): Promise<void> {
    this.loading = true;
    try {
      const saved = await this.api().profileState(this.profile);
      // A save that finished meanwhile knows a newer revision than this answer.
      this.revision = Math.max(this.revision, saved.revision);
      if (this.take(saved.state, settingsFromPi)) this.changed();
    } finally {
      this.loading = false;
    }
  }

  /** Checks the Pi every 10 s, and when the app is shown again, for what other devices changed; returns how to stop. */
  watch(): () => void {
    if (this.watching) return this.watching;
    const interval = window.setInterval(() => void this.check(), CHECK_EVERY_MS);
    const onShown = () => {
      if (document.visibilityState === "visible") void this.check();
    };
    document.addEventListener("visibilitychange", onShown);
    this.watching = () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onShown);
      this.watching = null;
    };
    return this.watching;
  }

  /** Loads the Pi's copy if another device saved since, unless this device is about to save. */
  async check(): Promise<void> {
    if (this.checking || this.loading || this.saving || this.timer !== undefined) return;
    this.checking = true;
    try {
      const { revision } = await this.api().profileRevision(this.profile);
      if (revision !== this.revision && !this.saving && this.timer === undefined) await this.load();
    } catch {
      // Asked again at the next check.
    } finally {
      this.checking = false;
    }
  }

  /** Saves to the Pi shortly, gathering changes that come close together. */
  changed(): void {
    if (this.merging) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.save(), this.delayMs);
  }

  async save(): Promise<void> {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.saving) {
      this.again = true;
      return;
    }
    this.saving = true;
    try {
      if (!(await this.trySave())) this.timer = window.setTimeout(() => void this.save(), RETRY_AFTER_MS);
    } catch {
      // Refused for good, e.g. too large; the next change tries again.
    } finally {
      this.saving = false;
    }
    if (this.again) {
      this.again = false;
      await this.save();
    }
  }

  /** False when it's worth trying again later: the Pi was out of reach, or other devices kept saving first. */
  private async trySave(): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_CONFLICTS; attempt++) {
      try {
        this.revision = (await this.api().saveProfileState(this.profile, this.revision, this.document())).revision;
        return true;
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (e.status === 409 && isProfileState(e.body)) {
          this.revision = e.body.revision;
          this.take(e.body.state);
        } else if (e.status >= 400 && e.status < 500) {
          throw e;
        } else {
          return false;
        }
      }
    }
    return false;
  }

  private document(): ProfileDocument {
    const { serverUrl: _, ...settings } = this.settings();
    return { history: this.history.state(), settings };
  }

  /**
   * Merges the Pi's copy in; returns whether this device has something the Pi lacks.
   * Settings stay with each device: the Pi's copy, the last one saved anywhere,
   * only sets up a device that never saved its own, as after a reinstall.
   */
  private take(state: Record<string, unknown> | null, settingsFromPi = false): boolean {
    const theirs = state as Partial<ProfileDocument> | null;
    this.merging = true;
    try {
      if (theirs?.history) this.history.merge(theirs.history);
      const mine = this.settings();
      const fresh = mine.changedAt === undefined || settingsFromPi;
      if (theirs?.settings && fresh) this.applySettings({ ...theirs.settings, serverUrl: mine.serverUrl });
    } finally {
      this.merging = false;
    }
    const historyDiffers = canonical(this.history.state()) !== canonical(theirs?.history ?? null);
    const settingsNewer = !theirs?.settings || (this.settings().changedAt ?? 0) > (theirs.settings.changedAt ?? 0);
    return historyDiffers || settingsNewer;
  }
}
