import type { Item } from "./api/types";

/** How far one video was watched. */
export interface Progress {
  /** Where watching stopped, in seconds; 0 once finished. */
  position: number;
  duration: number;
  /** Watched to the end at least once; stays set when watched again. */
  finished: boolean;
  at: number;
}

/** What to play next for a show or movie watched recently. */
export interface Recent {
  /** Episodes of one show share a key, so only the latest of them is listed. */
  key: string;
  item: Item;
  /** The episodes after `item`, for Next episode. */
  following: Item[];
  at: number;
}

export interface Marks {
  /** How much is watched, 0–1, while partly watched. */
  progress?: number;
  seen?: boolean;
}

interface Saved {
  progress: Record<string, Progress>;
  recent: Recent[];
}

const KEY = "svt-tv-history";
/** Less than this isn't remembered, so trying something briefly doesn't list it. */
export const MIN_WATCHED_S = 30;
const MAX_RECENT = 30;
const MAX_PROGRESS = 2000;
const MAX_FOLLOWING = 25;
const END_MARGIN_S = 120;
const END_MARGIN_SHARE = 0.05;

/** Whether `position` counts as watched to the end: the credits started, or the last few minutes. */
export function reachedEnd(item: Item, position: number, duration: number): boolean {
  if (item.credits_at && position >= item.credits_at) return true;
  return duration > 0 && duration - position <= Math.min(END_MARGIN_S, duration * END_MARGIN_SHARE);
}

function recentKey(item: Item): string {
  return item.kind === "episode" && item.show_title ? `show:${item.show_title}` : `item:${item.id}`;
}

/** What was watched and how far, kept in the TV's own storage. */
export class WatchHistory {
  private saved: Saved;
  /** Goes up with every change, so screens can tell when to redraw. */
  version = 0;

  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null,
    private readonly now: () => number = Date.now,
  ) {
    this.saved = this.load();
  }

  private load(): Saved {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Saved>;
        return { progress: saved.progress ?? {}, recent: saved.recent ?? [] };
      }
    } catch {
      // Unreadable storage; start over.
    }
    return { progress: {}, recent: [] };
  }

  private save(): void {
    this.version += 1;
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.saved));
    } catch {
      // Storage full or blocked; the history lasts until the app closes.
    }
  }

  progress(item: Item): Progress | null {
    return (item.video_id && this.saved.progress[item.video_id]) || null;
  }

  /** Where to start playing `item`: where it was left, or 0. */
  resumeAt(item: Item): number {
    const progress = this.progress(item);
    if (!progress || progress.position < MIN_WATCHED_S) return 0;
    return reachedEnd(item, progress.position, progress.duration) ? 0 : progress.position;
  }

  marks(item: Item): Marks {
    const progress = this.progress(item);
    if (!progress) return { progress: undefined, seen: undefined };
    const resume = this.resumeAt(item);
    return {
      progress: resume > 0 && progress.duration > 0 ? Math.min(resume / progress.duration, 1) : undefined,
      seen: progress.finished || undefined,
    };
  }

  /** Remembers how far `item` got; `finished` also when it reached the end by itself. */
  record(item: Item, following: Item[], position: number, duration: number, finished = false): void {
    const id = item.video_id;
    if (!id) return;
    const done = finished || reachedEnd(item, position, duration);
    const previous = this.saved.progress[id];
    if (!done && position < MIN_WATCHED_S) return;
    const at = this.now();
    this.saved.progress[id] = {
      position: done ? 0 : Math.floor(position),
      duration: Math.round(duration),
      finished: done || (previous?.finished ?? false),
      at,
    };
    const key = recentKey(item);
    if (following.length === 0) following = this.followingFromRecent(key, item);
    const next = done && !following[0]?.drm ? following[0] : undefined;
    const entry: Recent = {
      key,
      item: next ?? item,
      following: (next ? following.slice(1) : following).slice(0, MAX_FOLLOWING),
      at,
    };
    this.saved.recent = [entry, ...this.saved.recent.filter((r) => r.key !== entry.key)].slice(0, MAX_RECENT);
    this.prune();
    this.save();
  }

  /** Started somewhere that doesn't know the next episodes, such as the start page: what the show's entry knew. */
  private followingFromRecent(key: string, item: Item): Item[] {
    const recent = this.saved.recent.find((r) => r.key === key);
    if (!recent) return [];
    if (recent.item.id === item.id) return recent.following;
    const at = recent.following.findIndex((e) => e.id === item.id);
    return at >= 0 ? recent.following.slice(at + 1) : [];
  }

  /** Newest first. */
  recent(): Recent[] {
    return [...this.saved.recent];
  }

  /** What to continue with on a show's page. */
  forShow(showTitle: string): Recent | null {
    return this.saved.recent.find((r) => r.key === `show:${showTitle}`) ?? null;
  }

  /** Takes `item` off the recent list, e.g. after SVT removed it. */
  forget(item: Item): void {
    const before = this.saved.recent.length;
    this.saved.recent = this.saved.recent.filter((r) => r.item.id !== item.id);
    if (this.saved.recent.length !== before) this.save();
  }

  private prune(): void {
    const entries = Object.entries(this.saved.progress);
    if (entries.length <= MAX_PROGRESS) return;
    entries.sort(([, a], [, b]) => b.at - a.at);
    this.saved.progress = Object.fromEntries(entries.slice(0, MAX_PROGRESS));
  }
}
