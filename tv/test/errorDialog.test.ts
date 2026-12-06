import { describe, expect, it, vi } from "vitest";
import { type Failure, SubtitleErrorDialog, autoRetryable, readyText } from "../src/player/errorDialog";
import type { Timers } from "../src/subtitles/loader";

function manualTimers(): Timers & { tick(): void; pending: number } {
  let queue: (() => void)[] = [];
  return {
    setTimeout: (fn) => {
      queue.push(fn);
      return queue.length;
    },
    clearTimeout: () => (queue = []),
    tick() {
      const fns = queue;
      queue = [];
      fns.forEach((fn) => fn());
    },
    get pending() {
      return queue.length;
    },
  };
}

const failure = (overrides: Partial<Failure> = {}): Failure => ({
  kind: "service",
  detail: "API error 529: overloaded",
  languageName: "Chinese",
  readyUntilMs: 125_000,
  retryInS: 3,
  offerSwedish: true,
  ...overrides,
});

const labels = (dialog: SubtitleErrorDialog) =>
  [...dialog.element.querySelectorAll(".dialog__button")].map((b) => b.textContent);

describe("SubtitleErrorDialog", () => {
  it("explains the failure and what is still available", () => {
    const dialog = new SubtitleErrorDialog(vi.fn(), manualTimers());
    dialog.open(failure());

    expect(dialog.element.textContent).toContain("E-SVC");
    expect(dialog.element.textContent).toContain("didn't respond");
    expect(dialog.element.textContent).toContain("ready up to 2:05");
    expect(dialog.element.textContent).toContain("API error 529");
    expect(labels(dialog)).toEqual(["Try again", "Show Swedish", "Change language"]);
  });

  it("retries by itself after the countdown", () => {
    const timers = manualTimers();
    const onChoice = vi.fn();
    const dialog = new SubtitleErrorDialog(onChoice, timers);
    dialog.open(failure({ retryInS: 2 }));
    expect(dialog.element.textContent).toContain("in 2 s");

    timers.tick();
    expect(dialog.element.textContent).toContain("in 1 s");
    timers.tick();

    expect(onChoice).toHaveBeenCalledWith("autoRetry");
    expect(dialog.isOpen).toBe(false);
    expect(timers.pending).toBe(0);
  });

  it("doesn't count down for errors that need fixing, and Back dismisses", () => {
    const timers = manualTimers();
    const onChoice = vi.fn();
    const dialog = new SubtitleErrorDialog(onChoice, timers);
    dialog.open(failure({ kind: "config", retryInS: null, offerSwedish: false }));

    expect(timers.pending).toBe(0);
    expect(dialog.element.textContent).toContain("E-KEY");
    expect(labels(dialog)).toEqual(["Try again", "Change language"]);
    expect(dialog.onAction("left")).toBe(true);
    dialog.onAction("back");
    expect(onChoice).toHaveBeenCalledWith("dismiss");
  });

  it("moves between buttons and picks with OK", () => {
    const onChoice = vi.fn();
    const dialog = new SubtitleErrorDialog(onChoice, manualTimers());
    dialog.open(failure());
    dialog.onAction("right");
    expect(dialog.element.querySelector(".is-focused")?.textContent).toBe("Show Swedish");
    dialog.onAction("enter");
    expect(onChoice).toHaveBeenCalledWith("swedish");
  });

  it("only auto-retries kinds that can heal on their own", () => {
    expect(autoRetryable("config")).toBe(false);
    expect(autoRetryable("service")).toBe(true);
    expect(autoRetryable("connection")).toBe(true);
    expect(readyText(failure({ readyUntilMs: 0 }))).toBe("No Chinese subtitles are ready yet.");
  });
});
