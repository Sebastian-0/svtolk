import type { ApiClient } from "../api/client";
import type { SubtitleStatus } from "../api/types";

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const browserTimers: Timers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

/**
 * Asks the Pi to translate a video's subtitles and polls until they are done,
 * reporting each update so playback can show lines as soon as they exist.
 */
export class SubtitleLoader {
  private handle: unknown = null;
  private stopped = false;
  private failures = 0;

  constructor(
    private readonly api: Pick<ApiClient, "startSubtitles" | "subtitleStatus">,
    private readonly videoId: string,
    private readonly language: string,
    private readonly onUpdate: (status: SubtitleStatus) => void,
    private readonly onError: (message: string) => void,
    private readonly pollMs = 2000,
    private readonly timers: Timers = browserTimers,
  ) {}

  async start(): Promise<void> {
    try {
      this.accept(await this.api.startSubtitles(this.videoId, this.language));
    } catch (e) {
      this.fail(e);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.handle !== null) this.timers.clearTimeout(this.handle);
    this.handle = null;
  }

  private accept(status: SubtitleStatus): void {
    if (this.stopped) return;
    this.failures = 0;
    this.onUpdate(status);
    if (status.state === "translating") this.schedule();
  }

  private schedule(): void {
    this.handle = this.timers.setTimeout(() => void this.poll(), this.pollMs);
  }

  private async poll(): Promise<void> {
    this.handle = null;
    if (this.stopped) return;
    try {
      this.accept(await this.api.subtitleStatus(this.videoId, this.language));
    } catch (e) {
      this.failures += 1;
      if (this.failures >= 3) this.fail(e);
      else this.schedule();
    }
  }

  private fail(e: unknown): void {
    if (this.stopped) return;
    this.onError(e instanceof Error ? e.message : String(e));
  }
}
