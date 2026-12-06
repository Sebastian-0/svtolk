import type { Cue } from "../api/types";

/** Cues sorted by start time, answering "what is on screen at time t". */
export class CueTrack {
  private cues: Cue[] = [];

  get size(): number {
    return this.cues.length;
  }

  set(cues: Cue[]): void {
    this.cues = [...cues].sort((a, b) => a.start_ms - b.start_ms);
  }

  /** The text to show at `ms`, joining overlapping cues; "" when nothing. */
  textAt(ms: number): string {
    let low = 0;
    let high = this.cues.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.cues[mid].start_ms <= ms) low = mid + 1;
      else high = mid;
    }
    const active: string[] = [];
    for (let i = low - 1; i >= 0 && active.length < 3; i--) {
      const cue = this.cues[i];
      if (cue.end_ms > ms) active.unshift(cue.text);
      else if (ms - cue.start_ms > 60_000) break;
    }
    return active.join("\n");
  }
}
