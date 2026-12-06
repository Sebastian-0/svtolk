import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OkHold } from "../src/input/hold";
import type { Action } from "../src/input/keys";

describe("OkHold", () => {
  let sent: Action[];
  let hold: OkHold;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    hold = new OkHold((action) => sent.push(action), 600);
  });
  afterEach(() => vi.useRealTimers());

  it("sends OK when a short press is let go", () => {
    expect(hold.keydown("enter", true)).toBe(true);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(hold.keyup("enter")).toBe(true);
    expect(sent).toEqual(["enter"]);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual(["enter"]);
  });

  it("sends menu instead once OK is held, ignoring the key's repeats", () => {
    hold.keydown("enter", true);
    vi.advanceTimersByTime(300);
    expect(hold.keydown("enter", true)).toBe(true);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual(["menu"]);
    hold.keyup("enter");
    expect(sent).toEqual(["menu"]);
  });

  it("drops a press when another key comes before OK is let go, or the app loses focus", () => {
    hold.keydown("enter", true);
    expect(hold.keydown("back", true)).toBe(false);
    hold.keyup("enter");
    hold.keydown("enter", true);
    hold.cancel();
    vi.advanceTimersByTime(1000);
    hold.keyup("enter");
    expect(sent).toEqual([]);

    hold.keydown("enter", true);
    hold.keyup("enter");
    expect(sent).toEqual(["enter"]);
  });

  it("leaves OK alone where there is no menu, and other keys always", () => {
    expect(hold.keydown("enter", false)).toBe(false);
    expect(hold.keyup("enter")).toBe(false);
    expect(hold.keydown("down", true)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
  });
});
