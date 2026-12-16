import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "../src/api/client";
import { actionFor, isTypingTarget } from "../src/input/keys";
import { FocusGrid } from "../src/nav/focus";
import { SettingsStore, defaultServerUrl, normalizeServerUrl } from "../src/settings";
import { SubtitleLoader, type Timers } from "../src/subtitles/loader";
import { CueTrack } from "../src/subtitles/track";
import { formatAirTime, formatDuration, LOCALES, languageName, type MessageKey, menuLocale, setLocale, t } from "../src/i18n";
import { en } from "../src/i18n/messages";
import { formatClock } from "../src/ui/dom";
import { fakeApi, status } from "./helpers";

afterEach(() => setLocale("en"));

describe("ApiClient", () => {
  it("encodes paths and parses JSON", async () => {
    const { api, calls } = fakeApi({ "/api/catalog/details?path=%2Fvideo%2Fa%20b": { item: { id: "x" }, seasons: [] } });

    const details = await api.details("/video/a b");

    expect(details.item.id).toBe("x");
    expect(calls).toEqual(["GET /api/catalog/details?path=%2Fvideo%2Fa%20b"]);
  });

  it("uses POST to start subtitles", async () => {
    const { api, calls } = fakeApi({ "/api/subtitles/v1/zh-Hans": status() });

    await api.startSubtitles("v1", "zh-Hans");

    expect(calls).toEqual(["POST /api/subtitles/v1/zh-Hans"]);
  });

  it("surfaces the server's error detail and network failures", async () => {
    const { api } = fakeApi({ "/api/catalog/start": new TypeError("offline") });

    await expect(api.categories()).rejects.toMatchObject({ message: "not found", status: 404 });
    await expect(api.start()).rejects.toBeInstanceOf(ApiError);
    await expect(api.start()).rejects.toThrow("Cannot reach the server");
  });
});

describe("CueTrack", () => {
  const track = new CueTrack();
  track.set([
    { start_ms: 3000, end_ms: 5000, text: "second" },
    { start_ms: 1000, end_ms: 2000, text: "first" },
    { start_ms: 4000, end_ms: 6000, text: "overlap" },
  ]);

  it.each([
    [0, ""],
    [1000, "first"],
    [1999, "first"],
    [2000, ""],
    [3500, "second"],
    [4500, "second\noverlap"],
    [5500, "overlap"],
    [99_000, ""],
  ])("at %i ms shows %j", (ms, text) => {
    expect(track.textAt(ms)).toBe(text);
  });

  it("finds an overlapping long cue past shorter ones", () => {
    const long = new CueTrack();
    long.set([
      { start_ms: 0, end_ms: 10_000, text: "long" },
      { start_ms: 1000, end_ms: 1500, text: "a" },
      { start_ms: 2000, end_ms: 2500, text: "b" },
    ]);
    expect(long.textAt(3000)).toBe("long");
  });
});

describe("FocusGrid", () => {
  it("moves within rows and stops at edges", () => {
    const grid = new FocusGrid([3, 2]);
    expect(grid.move("left")).toBe(false);
    expect(grid.move("right")).toBe(true);
    expect(grid.move("right")).toBe(true);
    expect(grid.move("right")).toBe(false);
    expect(grid.position).toEqual({ row: 0, col: 2 });
  });

  it("remembers each row's column and clamps on move", () => {
    const grid = new FocusGrid([5, 2]);
    grid.focus(0, 4);
    grid.move("down");
    expect(grid.position).toEqual({ row: 1, col: 0 });
    grid.move("up");
    expect(grid.position).toEqual({ row: 0, col: 4 });
  });

  it("skips empty rows and handles no rows", () => {
    const grid = new FocusGrid([1, 0, 2]);
    grid.move("down");
    expect(grid.position?.row).toBe(2);
    expect(new FocusGrid([]).position).toBeNull();
    expect(new FocusGrid([0, 3]).position).toEqual({ row: 1, col: 0 });
  });

  it("keeps a valid position when rows shrink", () => {
    const grid = new FocusGrid([5]);
    grid.focus(0, 4);
    grid.setRows([2]);
    expect(grid.position).toEqual({ row: 0, col: 1 });
  });
});

describe("keys", () => {
  it("maps Samsung remote codes and keyboard keys", () => {
    expect(actionFor({ keyCode: 10009, key: "" })).toBe("back");
    expect(actionFor({ keyCode: 10252, key: "" })).toBe("playPause");
    expect(actionFor({ keyCode: 0, key: "ArrowLeft" })).toBe("left");
    expect(actionFor({ keyCode: 405, key: "" })).toBe("subtitles");
    expect(actionFor({ keyCode: 83, key: "s" })).toBe("subtitles");
    expect(actionFor({ keyCode: 65, key: "a" })).toBeNull();
    expect(actionFor({ keyCode: 8, key: "Backspace" })).toBeNull();
  });

  it("maps the key names the Android TV app sends, which carry no key code", () => {
    const sent: Record<string, string> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      Enter: "enter",
      Escape: "back",
      MediaPlayPause: "playPause",
      MediaPlay: "play",
      MediaPause: "pause",
      MediaStop: "stop",
      MediaFastForward: "forward",
      MediaRewind: "rewind",
      ColorF2Yellow: "subtitles",
      ContextMenu: "menu",
    };
    for (const [key, action] of Object.entries(sent)) expect(actionFor({ keyCode: 0, key })).toBe(action);
  });

  it("recognises text fields", () => {
    expect(isTypingTarget(document.createElement("input"))).toBe(true);
    expect(isTypingTarget(document.createElement("div"))).toBe(false);
  });
});

describe("settings", () => {
  it("round-trips and survives broken storage", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const defaults = { serverUrl: "", language: "en", subtitlesOn: true, look: "classic", thumbnails: "teletext" as const };
    const store = new SettingsStore(storage, defaults);
    store.save({ ...defaults, language: "zh-Hans" });
    expect(store.load().language).toBe("zh-Hans");

    data.set("svt-tv-settings", "{not json");
    expect(store.load()).toEqual(defaults);
    expect(new SettingsStore(null, defaults).load()).toEqual(defaults);
  });

  it.each([
    ["192.168.1.20", "http://192.168.1.20:8000"],
    ["http://pi.local:9000/", "http://pi.local:9000"],
    ["https://pi.example", "https://pi.example:8000"],
    ["  ", ""],
  ])("normalizes %j", (input, expected) => {
    expect(normalizeServerUrl(input)).toBe(expected);
  });

  it("uses the page origin only when served over http", () => {
    expect(defaultServerUrl({ protocol: "http:", origin: "http://pi:8000" })).toBe("http://pi:8000");
    expect(defaultServerUrl({ protocol: "file:", origin: "null" })).toBe("");
    expect(defaultServerUrl({ protocol: "file:", origin: "null" }, "192.168.0.156:8765")).toBe("http://192.168.0.156:8765");
    expect(defaultServerUrl({ protocol: "http:", origin: "http://pi:8000" }, "192.168.0.156:8765")).toBe("http://pi:8000");
  });
});

describe("formatting", () => {
  it("formats durations and clocks", () => {
    expect(formatDuration(3000)).toBe("50 min");
    expect(formatDuration(4500)).toBe("1 h 15 min");
    const now = new Date(2026, 11, 4, 12, 0);
    expect(formatAirTime(new Date(2026, 11, 4, 19, 30), now)).toBe("today 19:30");
    expect(formatAirTime(new Date(2026, 11, 5, 9, 5), now)).toBe("tomorrow 09:05");
    expect(formatAirTime(new Date(2027, 0, 10, 19, 30), now)).toBe("Sun 10 Jan 19:30");
    setLocale("zh-Hans");
    expect(formatAirTime(new Date(2026, 11, 5, 9, 5), now)).toBe("明天 09:05");
    expect(formatAirTime(new Date(2027, 0, 10, 19, 30), now)).toBe("1月10日 周日 19:30");
    setLocale("sv");
    expect(formatAirTime(new Date(2027, 0, 10, 19, 30), now)).toBe("sön 10 jan 19:30");
    setLocale("de");
    expect(formatAirTime(new Date(2027, 0, 10, 19, 30), now)).toBe("So 10. Jan 19:30");
    setLocale("uk");
    expect(formatAirTime(new Date(2027, 0, 10, 19, 30), now)).toBe("нд 10 січ 19:30");
    setLocale("en");
  });

  it("keeps every placeholder in every menu language", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const { value } of LOCALES) {
      for (const key of Object.keys(en) as MessageKey[]) {
        setLocale("en");
        const english = placeholders(t(key));
        setLocale(value);
        expect([value, key, placeholders(t(key))]).toEqual([value, key, english]);
      }
    }
  });

  it("translates the menus, filling in placeholders", () => {
    expect(t("nothingFound", { query: "bron" })).toBe("Nothing found for “bron”.");
    setLocale("zh-Hans");
    expect(t("goingBackIn", { n: 9 })).toBe("9 秒后返回");
    setLocale("en");
    expect(menuLocale(undefined)).toBe("en");
    expect(menuLocale("sv")).toBe("sv");
    expect(menuLocale("klingon")).toBe("en");
    setLocale("zh-Hans");
    expect(formatDuration(4500)).toBe("1 小时 15 分钟");
    expect(languageName("en", "English")).toBe("英语");
    expect(formatDuration(null)).toBe("");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(3725)).toBe("1:02:05");
  });
});

describe("SubtitleLoader", () => {
  function manualTimers(): Timers & { run(): void; pending: number } {
    let queue: (() => void)[] = [];
    return {
      setTimeout: (fn) => {
        queue.push(fn);
        return queue.length;
      },
      clearTimeout: () => (queue = []),
      run() {
        const fns = queue;
        queue = [];
        fns.forEach((fn) => fn());
      },
      get pending() {
        return queue.length;
      },
    };
  }

  it("polls while translating and stops when done", async () => {
    const translating = status({ state: "translating", translated: 1, cues: status().cues.slice(0, 1) });
    const api = {
      startSubtitles: vi.fn().mockResolvedValue(translating),
      subtitleStatus: vi.fn().mockResolvedValueOnce(translating).mockResolvedValueOnce(status()),
    };
    const updates: string[] = [];
    const timers = manualTimers();
    const loader = new SubtitleLoader(api, "v1", "en", (s) => updates.push(s.state), () => undefined, 10, timers);

    await loader.start();
    timers.run();
    await Promise.resolve();
    await Promise.resolve();
    timers.run();
    await Promise.resolve();
    await Promise.resolve();

    expect(updates).toEqual(["translating", "translating", "done"]);
    expect(timers.pending).toBe(0);
  });

  it("reports an error after repeated poll failures, and nothing after stop", async () => {
    const api = {
      startSubtitles: vi.fn().mockResolvedValue(status({ state: "translating" })),
      subtitleStatus: vi.fn().mockRejectedValue(new Error("down")),
    };
    const errors: string[] = [];
    const timers = manualTimers();
    const loader = new SubtitleLoader(api, "v1", "en", () => undefined, (m) => errors.push(m), 10, timers);

    await loader.start();
    for (let i = 0; i < 3; i++) {
      timers.run();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(errors).toEqual(["down"]);

    loader.stop();
    expect(timers.pending).toBe(0);
  });
});

describe("ApiClient timeouts", () => {
  it("gives up on a server that never answers", async () => {
    const hang = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const api = new ApiClient("http://pi:8000", hang, 20);

    await expect(api.start()).rejects.toThrow("didn't answer in time");
  });
});
