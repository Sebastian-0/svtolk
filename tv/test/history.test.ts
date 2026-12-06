import { describe, expect, it } from "vitest";
import { MIN_WATCHED_S, WatchHistory, reachedEnd } from "../src/history";
import { item } from "./helpers";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

const ep1 = item({ id: "e1", video_id: "v1", title: "Avsnitt 1", credits_at: 2900 });
const ep2 = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
const ep3 = item({ id: "e3", video_id: "v3", title: "Avsnitt 3", episode: 3 });
const movie = item({ id: "m1", video_id: "vm", kind: "movie", title: "Jagten", show_title: null, duration_s: 6000 });

describe("WatchHistory", () => {
  it("forgets brief tries but remembers longer watching, and resumes there", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2], MIN_WATCHED_S - 1, 3000);
    expect(history.recent()).toEqual([]);
    expect(history.resumeAt(ep1)).toBe(0);

    history.record(ep1, [ep2], 1200.7, 3000);
    expect(history.resumeAt(ep1)).toBe(1200);
    expect(history.marks(ep1)).toEqual({ progress: 0.4, seen: undefined });
    expect(history.recent().map((r) => r.item.id)).toEqual(["e1"]);
  });

  it("counts the credits as the end, then lists the show's next episode", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2, ep3], 2900, 3000);

    expect(history.resumeAt(ep1)).toBe(0);
    expect(history.marks(ep1)).toEqual({ progress: undefined, seen: true });
    const [recent] = history.recent();
    expect(recent.item.id).toBe("e2");
    expect(recent.following.map((e) => e.id)).toEqual(["e3"]);
    expect(history.forShow("Bron")?.item.id).toBe("e2");
  });

  it("keeps a finished video listed when nothing follows it, still marked seen when watched again", () => {
    const history = new WatchHistory(null);
    history.record(movie, [], 5950, 6000);
    expect(history.recent().map((r) => r.item.id)).toEqual(["m1"]);

    history.record(movie, [], 600, 6000);
    expect(history.marks(movie)).toEqual({ progress: 0.1, seen: true });
  });

  it("finishes on the caller's say-so, e.g. Next episode, and lists one entry per show, newest first", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2], 1000, 3000);
    history.record(movie, [], 1000, 6000);
    history.record(ep1, [ep2], 1500, 3000, true);
    expect(history.recent().map((r) => r.item.id)).toEqual(["e2", "m1"]);
  });

  it("ignores a brief replay of something already watched", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2], 2900, 3000);
    history.record(ep1, [ep2], 5, 3000);
    expect(history.forShow("Bron")?.item.id).toBe("e2");
    history.record(ep2, [], 1200, 3000);
    history.record(ep2, [], 5, 3000);
    expect(history.resumeAt(ep2)).toBe(1200);
  });

  it("knows the next episodes from the show's entry when started without them, as from the start page", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2, ep3], 1000, 3000);
    history.record(ep2, [], 2990, 3000);
    expect(history.forShow("Bron")?.item.id).toBe("e3");
  });

  it("doesn't offer a copy-protected next episode", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [{ ...ep2, drm: true }], 2950, 3000);
    expect(history.forShow("Bron")?.item.id).toBe("e1");
  });

  it("treats the last minutes as the end when there are no credits", () => {
    expect(reachedEnd(movie, 6000 - 120, 6000)).toBe(true);
    expect(reachedEnd(movie, 6000 - 121, 6000)).toBe(false);
    const clip = item({ kind: "clip", credits_at: null });
    expect(reachedEnd(clip, 284, 300)).toBe(false);
    expect(reachedEnd(clip, 286, 300)).toBe(true);
  });

  it("survives a restart through storage, and starts empty when that is unreadable", () => {
    const storage = memoryStorage();
    new WatchHistory(storage).record(ep1, [ep2], 1200, 3000);
    expect(new WatchHistory(storage).resumeAt(ep1)).toBe(1200);

    storage.data.set("svt-tv-history", "{not json");
    expect(new WatchHistory(storage).recent()).toEqual([]);
  });

  it("can drop a video from the list", () => {
    const history = new WatchHistory(null);
    history.record(movie, [], 1000, 6000);
    history.forget(movie);
    expect(history.recent()).toEqual([]);
    expect(history.resumeAt(movie)).toBe(1000);
  });
});
