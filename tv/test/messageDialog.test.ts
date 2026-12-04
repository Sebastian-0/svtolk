import { describe, expect, it, vi } from "vitest";
import { type Message, MessageDialog } from "../src/player/messageDialog";
import type { Timers } from "../src/subtitles/loader";

function manualTimers(): { timers: Timers; tick: () => void } {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    timers: {
      setTimeout: (fn) => {
        pending.set(++next, fn);
        return next;
      },
      clearTimeout: (handle) => void pending.delete(handle as number),
    },
    tick: () => {
      const due = [...pending.values()];
      pending.clear();
      due.forEach((fn) => fn());
    },
  };
}

const message: Message = {
  heading: "Can't play",
  title: "SVT has no stream for this video right now.",
  text: "",
  button: "Back",
  closeInS: 3,
  closingText: "Going back",
  modal: true,
};

describe("MessageDialog", () => {
  it("counts down and closes itself", () => {
    const { timers, tick } = manualTimers();
    const dialog = new MessageDialog(timers);
    const onClose = vi.fn();
    dialog.open(message, onClose);

    expect(dialog.element.textContent).toContain("Going back in 3 s");
    tick();
    expect(dialog.element.textContent).toContain("Going back in 2 s");
    tick();
    expect(onClose).not.toHaveBeenCalled();
    tick();
    expect(dialog.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on OK or Back and swallows other keys while open", () => {
    for (const key of ["enter", "back"] as const) {
      const { timers, tick } = manualTimers();
      const dialog = new MessageDialog(timers);
      const onClose = vi.fn();
      dialog.open(message, onClose);

      expect(dialog.onAction("left")).toBe(true);
      expect(dialog.isOpen).toBe(true);
      expect(dialog.onAction(key)).toBe(true);
      expect(dialog.isOpen).toBe(false);
      tick();
      tick();
      tick();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(dialog.onAction("enter")).toBe(false);
    }
  });

  it("lets other keys through when not modal, closing on the way", () => {
    const dialog = new MessageDialog(manualTimers().timers);
    const onClose = vi.fn();
    dialog.open({ ...message, modal: false }, onClose);

    expect(dialog.onAction("stop")).toBe(false);
    expect(dialog.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("dismiss closes without the close action", () => {
    const { timers, tick } = manualTimers();
    const dialog = new MessageDialog(timers);
    const onClose = vi.fn();
    dialog.open(message, onClose);
    dialog.dismiss();
    tick();
    tick();
    tick();
    expect(onClose).not.toHaveBeenCalled();
  });
});
