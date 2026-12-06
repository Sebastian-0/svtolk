import type { Action } from "./keys";

export const HOLD_MS = 600;

/**
 * Tells holding OK from pressing it, where the screen offers a menu for the
 * focused item: OK is then sent when the key is let go, and "menu" instead
 * once it has been held down for HOLD_MS.
 */
export class OkHold {
  private timer: number | undefined;
  private down = false;
  private held = false;

  constructor(
    private readonly send: (action: Action) => void,
    private readonly holdMs = HOLD_MS,
  ) {}

  /** Returns true when the key is taken here, to be sent later. */
  keydown(action: Action, wantsHold: boolean): boolean {
    if (action !== "enter") {
      // Another key while OK is down may change the screen, so the press is dropped.
      if (this.down) this.cancel();
      return false;
    }
    if (this.down) return true;
    if (!wantsHold) return false;
    this.down = true;
    this.held = false;
    this.timer = window.setTimeout(() => {
      this.held = true;
      this.send("menu");
    }, this.holdMs);
    return true;
  }

  /** Forgets a press whose key-up may never come, e.g. when the app is sent to the background. */
  cancel(): void {
    window.clearTimeout(this.timer);
    this.down = false;
    this.held = false;
  }

  /** Returns true when the key was taken here. */
  keyup(action: Action): boolean {
    if (action !== "enter" || !this.down) return false;
    window.clearTimeout(this.timer);
    this.down = false;
    if (!this.held) this.send("enter");
    return true;
  }
}
