import { describe, expect, it, vi } from "vitest";
import { type AndroidHost, restartOn } from "../src/android";

describe("restartOn", () => {
  const page = () => ({ origin: "http://192.168.1.20:8000", reload: vi.fn() });
  const host = (): AndroidHost => ({ exit: vi.fn(), connect: vi.fn(() => true) });

  it("has the Android app load the page from a new server", () => {
    const android = host();
    const location = page();
    restartOn("http://192.168.1.30:8765", android, location);
    expect(android.connect).toHaveBeenCalledWith("http://192.168.1.30:8765");
    expect(location.reload).not.toHaveBeenCalled();
  });

  it("reloads in place when the server is the same, or outside the Android app", () => {
    const android = host();
    const location = page();
    restartOn("http://192.168.1.20:8000", android, location);
    restartOn("http://192.168.1.30:8765", undefined, location);
    expect(android.connect).not.toHaveBeenCalled();
    expect(location.reload).toHaveBeenCalledTimes(2);
  });
});
