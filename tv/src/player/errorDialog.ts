import type { ErrorKind } from "../api/types";
import type { Action } from "../input/keys";
import type { Timers } from "../subtitles/loader";
import { formatClock, h } from "../ui/dom";

/** Server-reported kinds, plus "connection" for when the Pi itself can't be reached. */
export type FailureKind = ErrorKind | "connection";

export type DialogChoice = "retry" | "swedish" | "language" | "dismiss";

export interface Failure {
  kind: FailureKind;
  detail: string;
  languageName: string;
  /** Where the translated part ends, in ms; 0 when nothing was translated. */
  readyUntilMs: number;
  /** Seconds until an automatic retry, or null for none. */
  retryInS: number | null;
  /** Offer SVT's Swedish subtitles as a way out. */
  offerSwedish: boolean;
}

const COPY: Record<FailureKind, { code: string; title: string; hint: string }> = {
  config: {
    code: "E-KEY",
    title: "The translation service refused the request",
    hint: "The API key or model set on the Pi isn't accepted. Fix it there, then retry.",
  },
  service: {
    code: "E-SVC",
    title: "The translation service didn't respond",
    hint: "This is usually temporary.",
  },
  source: {
    code: "E-SVT",
    title: "SVT's subtitles couldn't be loaded",
    hint: "SVT didn't answer. This is usually temporary.",
  },
  internal: {
    code: "E-PI",
    title: "Translation stopped unexpectedly",
    hint: "Something went wrong on the Pi; its logs have the details.",
  },
  connection: {
    code: "E-NET",
    title: "Can't reach the Pi",
    hint: "Check that the Pi is on and on the same network.",
  },
};

/** Kinds where trying again later can work without anyone fixing anything. */
export function autoRetryable(kind: FailureKind): boolean {
  return kind !== "config";
}

export function readyText(failure: Failure): string {
  if (failure.readyUntilMs <= 0) return `No ${failure.languageName} subtitles are ready yet.`;
  return `${failure.languageName} subtitles are ready up to ${formatClock(failure.readyUntilMs / 1000)} and still show there.`;
}

const browserTimers: Timers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

/** Explains a failed translation over the paused video and offers ways forward. */
export class SubtitleErrorDialog {
  readonly element: HTMLElement;
  private readonly code: HTMLElement;
  private readonly title: HTMLElement;
  private readonly body: HTMLElement;
  private readonly buttons: HTMLElement;
  private readonly footer: HTMLElement;
  private choices: { choice: DialogChoice; label: string }[] = [];
  private focused = 0;
  private countdown: number | null = null;
  private timer: unknown = null;

  constructor(
    private readonly onChoice: (choice: DialogChoice) => void,
    private readonly timers: Timers = browserTimers,
  ) {
    this.code = h("span", { class: "dialog__code" });
    this.title = h("h2", { class: "dialog__title" });
    this.body = h("div", { class: "dialog__body" });
    this.buttons = h("div", { class: "dialog__buttons" });
    this.footer = h("div", { class: "dialog__footer" });
    this.element = h(
      "div",
      { class: "player__dialog", attrs: { role: "alertdialog" } },
      h("div", { class: "dialog__head" }, h("span", { class: "dialog__heading", text: "Translation stopped" }), this.code),
      h("div", { class: "dialog__main" }, this.title, this.body, this.buttons, this.footer),
    );
    this.element.hidden = true;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(failure: Failure): void {
    const copy = COPY[failure.kind];
    this.code.textContent = copy.code;
    this.title.textContent = copy.title;
    this.body.replaceChildren(
      h("p", { text: readyText(failure) }),
      h("p", { class: "dialog__hint", text: copy.hint }),
    );
    this.choices = [
      { choice: "retry", label: "Try again" },
      ...(failure.offerSwedish ? [{ choice: "swedish" as const, label: "Show Swedish" }] : []),
      { choice: "language", label: "Change language" },
    ];
    this.focused = 0;
    this.stopCountdown();
    this.countdown = failure.retryInS;
    this.footer.replaceChildren(
      h("span", { class: "dialog__countdown" }),
      h("span", { class: "dialog__detail", text: failure.detail }),
    );
    this.element.hidden = false;
    this.paint();
    if (this.countdown !== null) this.timer = this.timers.setTimeout(() => this.tick(), 1000);
  }

  close(): void {
    this.stopCountdown();
    this.element.hidden = true;
  }

  /** Takes every key while open; Back keeps watching with what is translated. */
  onAction(action: Action): boolean {
    if (!this.isOpen) return false;
    if (action === "left") this.focused = Math.max(0, this.focused - 1);
    else if (action === "right") this.focused = Math.min(this.choices.length - 1, this.focused + 1);
    else if (action === "enter") this.pick(this.choices[this.focused].choice);
    else if (action === "back" || action === "stop") this.pick("dismiss");
    if (this.isOpen) this.paint();
    return true;
  }

  private pick(choice: DialogChoice): void {
    this.close();
    this.onChoice(choice);
  }

  private tick(): void {
    this.timer = null;
    if (this.countdown === null || !this.isOpen) return;
    this.countdown -= 1;
    if (this.countdown <= 0) {
      this.pick("retry");
      return;
    }
    this.paint();
    this.timer = this.timers.setTimeout(() => this.tick(), 1000);
  }

  private stopCountdown(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.countdown = null;
  }

  private paint(): void {
    this.buttons.replaceChildren(
      ...this.choices.map(({ choice, label }, i) =>
        h(
          "div",
          { class: `dialog__button dialog__button--${choice}${i === this.focused ? " is-focused" : ""}` },
          h("span", { class: "dialog__key" }),
          label,
        ),
      ),
    );
    const countdown = this.footer.querySelector(".dialog__countdown");
    if (countdown) {
      countdown.textContent = this.countdown === null ? "" : `Trying again automatically in ${this.countdown} s · `;
    }
  }
}
