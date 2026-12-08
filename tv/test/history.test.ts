import { describe, expect, it } from "vitest";
import { MIN_WATCHED_S, WatchHistory, canWatchLater, reachedEnd } from "../src/history";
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

  it("marks videos seen or not without watching them", () => {
    const history = new WatchHistory(null);
    history.setSeen([ep2, ep3], true);
    expect(history.marks(ep2)).toEqual({ progress: undefined, seen: true });
    expect(history.recent()).toEqual([]);
    history.setSeen([ep2], false);
    expect(history.progress(ep2)).toBeNull();
  });

  it("moves Recently watched on to the next episode, and a movie off Watch later, when marked seen", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [ep2, ep3], 1000, 3000);
    history.setSeen([ep1], true);
    expect(history.forShow("Bron")?.item.id).toBe("e2");
    expect(history.forShow("Bron")?.following.map((e) => e.id)).toEqual(["e3"]);

    history.setLater(movie, true);
    history.setSeen([movie], true);
    expect(history.later()).toEqual([]);
  });

  it("moves on when the show's page lists an episode that wasn't out when the last one was finished", () => {
    const history = new WatchHistory(null);
    history.record({ ...ep2, show_path: "/bron" }, [], 2990, 3000);
    expect(history.waiting().map((r) => r.item.id)).toEqual(["e2"]);

    history.updateShow("Bron", [{ name: "Säsong 1", episodes: [ep1, ep2] }]);
    expect(history.forShow("Bron")?.item.id).toBe("e2");
    history.updateShow("Bron", [{ name: "Säsong 1", episodes: [ep1, ep2, ep3] }]);
    expect(history.forShow("Bron")?.item.id).toBe("e3");
    expect(history.waiting()).toEqual([]);
  });

  it("lists the shows waiting for an episode least recently asked first", () => {
    let now = 0;
    const history = new WatchHistory(null, () => (now += 1));
    const finish = (title: string) =>
      history.record(item({ id: title, video_id: title, show_title: title, show_path: `/${title}` }), [], 2990, 3000);
    finish("a");
    finish("b");
    history.record(item({ id: "x", video_id: "x", show_title: "x", show_path: null }), [], 2990, 3000);
    expect(history.waiting().map((r) => r.key)).toEqual(["show:b", "show:a"]);
    const version = history.version;
    history.checked("show:b");
    expect(history.waiting().map((r) => r.key)).toEqual(["show:a", "show:b"]);
    expect(history.version).toBe(version);
  });

  it("learns the episodes after one being watched, and leaves a show alone when the episode is gone", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [], 1000, 3000);
    history.updateShow("Bron", [{ name: "Säsong 1", episodes: [ep1, ep2] }]);
    expect(history.forShow("Bron")?.following.map((e) => e.id)).toEqual(["e2"]);
    expect(history.forShow("Bron")?.item.id).toBe("e1");

    const version = history.version;
    history.updateShow("Bron", [{ name: "Säsong 1", episodes: [ep2, ep3] }]);
    history.updateShow("Bron", [{ name: "Säsong 1", episodes: [ep1, ep2] }]);
    expect(history.version).toBe(version);
  });

  it("merges another copy entry by entry, the newer one winning", () => {
    let now = 0;
    const mine = new WatchHistory(null, () => (now += 1));
    const theirs = new WatchHistory(null, () => (now += 1));
    mine.record(ep1, [], 1000, 3000);
    theirs.record(ep1, [], 2000, 3000);
    theirs.record(movie, [], 600, 6000);
    mine.record({ ...ep2, show_title: "Other" }, [], 900, 3000);

    mine.merge(theirs.state());
    expect(mine.resumeAt(ep1)).toBe(2000);
    expect(mine.resumeAt(movie)).toBe(600);
    expect(mine.recent().map((r) => r.item.id)).toEqual(["e2", "m1", "e1"]);
  });

  it("keeps what was removed removed, unless added again later", () => {
    let now = 0;
    const mine = new WatchHistory(null, () => (now += 1));
    const theirs = new WatchHistory(null, () => (now += 1));
    theirs.record(movie, [], 600, 6000);
    theirs.setLater(movie, true);
    mine.merge(theirs.state());
    mine.forget(movie);
    mine.setLater(movie, false);

    theirs.merge(mine.state());
    expect(theirs.recent()).toEqual([]);
    expect(theirs.later()).toEqual([]);
    theirs.setLater(movie, true);
    mine.merge(theirs.state());
    expect(mine.isLater(movie)).toBe(true);
  });

  it("doesn't count merging a copy that adds nothing as a change", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [], 1200, 3000);
    const version = history.version;
    history.merge(history.state());
    expect(history.version).toBe(version);
  });

  it("reads Watch later saved before entries had a time", () => {
    const storage = memoryStorage();
    storage.data.set("svt-tv-history", JSON.stringify({ progress: {}, recent: [], later: [movie] }));
    expect(new WatchHistory(storage).later().map((i) => i.id)).toEqual(["m1"]);
  });

  it("keeps where a rewatch was left when marked not seen", () => {
    const history = new WatchHistory(null);
    history.record(ep1, [], 2950, 3000);
    history.record(ep1, [], 1200, 3000);
    history.setSeen([ep1], false);
    expect(history.marks(ep1)).toEqual({ progress: 0.4, seen: undefined });
  });

  it("keeps shows and movies for later, newest first, and lets a finished movie go", () => {
    const history = new WatchHistory(null);
    const show = item({ id: "s1", kind: "show", video_id: null, title: "Bron" });
    expect(canWatchLater(ep1)).toBe(false);
    history.setLater(ep1, true);
    history.setLater(movie, true);
    history.setLater(show, true);
    expect(history.later().map((i) => i.id)).toEqual(["s1", "m1"]);
    expect(history.isLater(show)).toBe(true);

    history.record(movie, [], 5990, 6000);
    expect(history.later().map((i) => i.id)).toEqual(["s1"]);
    history.setLater(show, false);
    expect(history.later()).toEqual([]);
  });

  it("can drop a video from the list", () => {
    const history = new WatchHistory(null);
    history.record(movie, [], 1000, 6000);
    history.forget(movie);
    expect(history.recent()).toEqual([]);
    expect(history.resumeAt(movie)).toBe(1000);
  });
});
