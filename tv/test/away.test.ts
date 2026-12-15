import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchAway, whenReachable } from "../src/away";

const HOUR = 60 * 60 * 1000;

describe("watchAway", () => {
  let clock = 0;
  let visibility: DocumentVisibilityState = "visible";
  let stop: () => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    clock = 0;
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function watch(): () => void {
    const onBack = vi.fn();
    stop = watchAway(onBack, 12 * HOUR, () => clock);
    return onBack;
  }

  function setVisible(visible: boolean): void {
    visibility = visible ? "visible" : "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  }

  it("starts over after being hidden for a long time, but not after a short break", () => {
    const onBack = watch();
    setVisible(false);
    clock += 3 * HOUR;
    setVisible(true);
    expect(onBack).not.toHaveBeenCalled();

    setVisible(false);
    clock += 13 * HOUR;
    setVisible(true);
    expect(onBack).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("notices the TV freezing the app without hiding it", () => {
    const onBack = watch();
    clock += 60_000;
    vi.advanceTimersByTime(60_000);
    expect(onBack).not.toHaveBeenCalled();

    clock += 13 * HOUR;
    vi.advanceTimersByTime(60_000);
    expect(onBack).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("starts over once when both signs of a long break show", () => {
    const onBack = watch();
    setVisible(false);
    clock += 13 * HOUR;
    vi.advanceTimersByTime(60_000);
    setVisible(true);
    vi.advanceTimersByTime(60_000);
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe("whenReachable", () => {
  afterEach(() => vi.useRealTimers());

  it("tries again until the server answers", async () => {
    vi.useFakeTimers();
    const ping = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
    const result = whenReachable(ping, 3, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe(true);
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it("gives up after its tries", async () => {
    vi.useFakeTimers();
    const ping = vi.fn().mockRejectedValue(new Error("offline"));
    const result = whenReachable(ping, 3, 1000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toBe(false);
    expect(ping).toHaveBeenCalledTimes(3);
  });
});
