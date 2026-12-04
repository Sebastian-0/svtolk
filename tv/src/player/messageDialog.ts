import type { Action } from "../input/keys";
import type { Timers } from "../subtitles/loader";
import { h } from "../ui/dom";
import { type MessageKey, t } from "../i18n";

export interface Message {
  title: string;
  button: string;
  closeInS: number;
  /** The countdown line, given the seconds left as {n}. */
  countdown: MessageKey;
  /** Takes every key while open. Otherwise only OK and Back close it, and other keys pass on to the player. */
  modal: boolean;
}

const browserTimers: Timers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

export class MessageDialog {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly button: HTMLElement;
  private readonly countdown: HTMLElement;
  private message: Message | null = null;
  private remainingS = 0;
  private timer: unknown = null;
  private onClose: () => void = () => undefined;

  constructor(private readonly timers: Timers = browserTimers) {
    this.title = h("h2", { class: "dialog__heading" });
    this.button = h("div", { class: "dialog__button dialog__button--ok is-focused" });
    this.countdown = h("span", { class: "dialog__countdown" });
    this.element = h(
      "div",
      { class: "player__dialog player__message", attrs: { role: "alertdialog" } },
      h("div", { class: "dialog__head" }, this.title),
      h("div", { class: "dialog__main" }, this.button, h("span", { class: "dialog__footer" }, this.countdown)),
    );
    this.element.hidden = true;
    this.button.addEventListener("click", () => this.onAction("enter"));
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(message: Message, onClose: () => void = () => undefined): void {
    this.stopTimer();
    this.message = message;
    this.onClose = onClose;
    this.title.textContent = message.title;
    this.button.replaceChildren(h("span", { class: "dialog__key" }), message.button);
    this.remainingS = message.closeInS;
    this.element.hidden = false;
    this.paint();
    this.timer = this.timers.setTimeout(() => this.tick(), 1000);
  }

  /** Closes without running the close action. */
  dismiss(): void {
    this.stopTimer();
    this.element.hidden = true;
  }

  onAction(action: Action): boolean {
    if (!this.isOpen) return false;
    const modal = this.message?.modal ?? true;
    if (action === "enter" || action === "back" || (modal && action === "stop")) {
      this.close();
      return true;
    }
    if (modal) return true;
    this.close();
    return false;
  }

  private close(): void {
    this.dismiss();
    this.onClose();
  }

  private tick(): void {
    this.timer = null;
    if (!this.isOpen) return;
    this.remainingS -= 1;
    if (this.remainingS <= 0) {
      this.close();
      return;
    }
    this.paint();
    this.timer = this.timers.setTimeout(() => this.tick(), 1000);
  }

  private stopTimer(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private paint(): void {
    this.countdown.textContent = t(this.message?.countdown ?? "closingIn", { n: this.remainingS });
  }
}
