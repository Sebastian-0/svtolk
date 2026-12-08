import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, type FetchFn } from "../src/api/client";
import { WatchHistory } from "../src/history";
import type { Settings } from "../src/settings";
import { ProfileSync } from "../src/sync";
import { item } from "./helpers";

/** A Pi that keeps one profile with revisions, as the server does. */
function fakePi(): {
  api: ApiClient;
  fetchFn: FetchFn;
  saved: () => { revision: number; state: Record<string, unknown> | null };
} {
  let revision = 0;
  let state: Record<string, unknown> | null = null;
  const fetchFn: FetchFn = async (_url, init) => {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { base: number; state: Record<string, unknown> };
      if (body.base !== revision) return new Response(JSON.stringify({ revision, state }), { status: 409 });
      revision += 1;
      state = body.state;
    }
    return new Response(JSON.stringify({ revision, state }), { status: 200 });
  };
  return { api: new ApiClient("http://pi:8000", fetchFn), fetchFn, saved: () => ({ revision, state }) };
}

class Device {
  settings: Settings;
  readonly history: WatchHistory;
  readonly sync: ProfileSync;

  constructor(api: ApiClient, now: () => number, settings: Partial<Settings> = {}) {
    this.settings = { serverUrl: "http://pi:8000", language: "en", subtitlesOn: true, look: "classic", thumbnails: "original", ...settings };
    this.history = new WatchHistory(null, now);
    this.sync = new ProfileSync(() => api, this.history, () => this.settings, (next) => (this.settings = next));
  }
}

const ep1 = item({ id: "e1", video_id: "v1" });
const ep2 = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
const movie = item({ id: "m1", video_id: "vm", kind: "movie", title: "Jagten", show_title: null });

describe("ProfileSync", () => {
  let clock = 1000;
  const now = () => (clock += 1);
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gives a reinstalled TV back its history and settings, keeping its own Pi address", async () => {
    const pi = fakePi();
    const before = new Device(pi.api, now, { language: "zh-Hans", changedAt: 5 });
    before.history.record(ep1, [ep2], 1200, 3000);
    await before.sync.save();

    const after = new Device(pi.api, now, { serverUrl: "http://other:8000" });
    await after.sync.load();
    expect(after.history.resumeAt(ep1)).toBe(1200);
    expect(after.settings).toMatchObject({ language: "zh-Hans", serverUrl: "http://other:8000" });
  });

  it("takes the Pi's settings after first-run setup, and over settings never changed on the device", async () => {
    const pi = fakePi();
    const before = new Device(pi.api, now, { language: "zh-Hans" });
    await before.sync.save();

    const fresh = new Device(pi.api, now);
    await fresh.sync.load();
    expect(fresh.settings.language).toBe("zh-Hans");

    const setUp = new Device(pi.api, now, { changedAt: Date.now() });
    await setUp.sync.load(true);
    expect(setUp.settings.language).toBe("zh-Hans");
    expect((pi.saved().state as { settings: Settings }).settings.language).toBe("zh-Hans");
  });

  it("keeps a change made on the device when the Pi's copy of the entry is older", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    tv.history.record(ep1, [ep2], 1200, 3000);
    await tv.sync.save();
    const stale = (pi.saved().state as { history: object }).history;

    tv.history.setSeen([ep1], true);
    tv.history.merge(stale);
    expect(tv.history.forShow({ id: "s-bron", title: "Bron" })?.item.id).toBe("e2");
  });

  it("saves what only the device had, a moment after it changes", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    await tv.sync.load();
    expect(pi.saved().revision).toBe(0);

    tv.history.setLater(movie, true);
    expect(pi.saved().revision).toBe(0);
    await vi.advanceTimersByTimeAsync(2500);
    expect(pi.saved().revision).toBe(1);
  });

  it("merges when another device saved in between, instead of overwriting it", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    const phone = new Device(pi.api, now);
    await tv.sync.load();
    await phone.sync.load();

    tv.history.record(ep1, [], 1200, 3000);
    await tv.sync.save();
    phone.history.setLater(movie, true);
    await phone.sync.save();

    const fresh = new Device(pi.api, now);
    await fresh.sync.load();
    expect(fresh.history.resumeAt(ep1)).toBe(1200);
    expect(fresh.history.isLater(movie)).toBe(true);
    expect(phone.history.resumeAt(ep1)).toBe(1200);
  });

  it("keeps removals removed when the other copy still has them", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    const phone = new Device(pi.api, now);
    tv.history.record(movie, [], 1000, 6000);
    tv.history.setLater(movie, true);
    await tv.sync.save();
    await phone.sync.load();

    phone.history.forget(movie);
    phone.history.setLater(movie, false);
    await phone.sync.save();
    await tv.sync.load();
    expect(tv.history.recent()).toEqual([]);
    expect(tv.history.later()).toEqual([]);

    tv.history.setLater(movie, true);
    await tv.sync.save();
    await phone.sync.load();
    expect(phone.history.isLater(movie)).toBe(true);
  });

  it("picks up what another device saved at the next check, and doesn't fetch it again when nothing changed", async () => {
    const pi = fakePi();
    const calls: string[] = [];
    const counted = new ApiClient("http://pi:8000", async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url.replace("http://pi:8000", "")}`);
      return pi.fetchFn(url, init);
    });
    const tv = new Device(counted, now);
    const phone = new Device(pi.api, now);
    await tv.sync.load();
    phone.history.setLater(movie, true);
    await phone.sync.save();

    const stop = tv.sync.watch();
    expect(tv.sync.watch()).toBe(stop);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tv.history.isLater(movie)).toBe(true);
    calls.length = 0;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toEqual(["GET /api/profiles/default/revision"]);
    stop();
  });

  it("keeps each device's own settings, and settles instead of saving back and forth", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now, { look: "svtolk", changedAt: 10 });
    const laptop = new Device(pi.api, now, { look: "classic", changedAt: 20 });
    await tv.sync.save();
    await laptop.sync.load();
    await vi.advanceTimersByTimeAsync(3000);
    laptop.settings = { ...laptop.settings, language: "zh-Hans", changedAt: 30 };
    await laptop.sync.save();

    await tv.sync.load();
    expect(tv.settings).toMatchObject({ look: "svtolk", language: "en" });
    await vi.advanceTimersByTimeAsync(3000);
    const settled = pi.saved().revision;
    await laptop.sync.check();
    await tv.sync.check();
    await vi.advanceTimersByTimeAsync(3000);
    expect(pi.saved().revision).toBe(settled);
  });

  it("settles when both devices bring the same saved item up to date", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    const laptop = new Device(pi.api, now);
    tv.history.setLater(movie, true);
    await tv.sync.save();
    await laptop.sync.load();

    const fresh = { ...movie, title: "Jagten (restaurerad)" };
    tv.history.refreshItem(fresh);
    tv.history.checked("later:m1");
    laptop.history.refreshItem(fresh);
    laptop.history.checked("later:m1");
    await tv.sync.save();
    await laptop.sync.save();
    await tv.sync.load();
    await vi.advanceTimersByTimeAsync(3000);
    const settled = pi.saved().revision;
    await tv.sync.check();
    await laptop.sync.check();
    await vi.advanceTimersByTimeAsync(3000);
    expect(pi.saved().revision).toBe(settled);
    expect(tv.history.later()[0].title).toBe("Jagten (restaurerad)");
  });

  it("waits with checking while its own changes are on their way", async () => {
    const pi = fakePi();
    const tv = new Device(pi.api, now);
    const load = vi.spyOn(tv.sync, "load");
    tv.history.setLater(movie, true);
    await tv.sync.check();
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps working on the device when the Pi can't be reached, and tries again later", async () => {
    let up = false;
    const pi = fakePi();
    const api = new ApiClient("http://pi:8000", async (url, init) => {
      if (!up) throw new TypeError("offline");
      return pi.fetchFn(url, init);
    });
    const tv = new Device(api, now);
    await expect(tv.sync.load()).rejects.toThrow();
    tv.history.record(ep1, [], 1200, 3000);
    await vi.advanceTimersByTimeAsync(2500);
    expect(pi.saved().revision).toBe(0);

    up = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(pi.saved().revision).toBe(1);
  });
});
