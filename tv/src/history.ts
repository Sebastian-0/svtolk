import type { Item, Season } from "./api/types";
import { nextEpisodes } from "./episodes";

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
  /** When it was last changed without being watched, which mustn't move it up the list; merging compares this. */
  changed?: number;
}

export interface Marks {
  /** How much is watched, 0–1, while partly watched. */
  progress?: number;
  seen?: boolean;
}

interface Later {
  item: Item;
  at: number;
  /** When it was last brought up to date from SVT; merging compares this. */
  changed?: number;
}

/** Something stored that the start page should look up again on SVT. */
export interface Due {
  key: string;
  path: string;
}

/** The whole history as saved, here and on the Pi. */
export interface HistoryState {
  progress: Record<string, Progress>;
  recent: Recent[];
  /** Shows and movies saved to watch later, newest first. */
  later: Later[];
  /**
   * When something was removed, by "progress:", "recent:" or "later:" and its id,
   * so that merging with another copy that still has it doesn't bring it back.
   */
  deleted: Record<string, number>;
}

const KEY = "svt-tv-history";
/** When each entry was last looked up on SVT: only a schedule, so kept apart from the history and never synced. */
const CHECKED_KEY = "svt-tv-history-checked";
/** The first few upcoming episodes keep their descriptions, for Next episode to play with. */
const FULL_FOLLOWING = 2;
/** Less than this isn't remembered, so trying something briefly doesn't list it. */
export const MIN_WATCHED_S = 30;
const MAX_RECENT = 30;
const MAX_PROGRESS = 2000;
const MAX_FOLLOWING = 25;
const MAX_LATER = 100;
const END_MARGIN_S = 120;
const END_MARGIN_SHARE = 0.05;
const KEEP_DELETED_MS = 180 * 24 * 3600 * 1000;

/** Whether `position` counts as watched to the end: the credits started, or the last few minutes. */
export function reachedEnd(item: Item, position: number, duration: number): boolean {
  if (item.credits_at && position >= item.credits_at) return true;
  return duration > 0 && duration - position <= Math.min(END_MARGIN_S, duration * END_MARGIN_SHARE);
}

/** Episodes are listed by their show: by its id, or by its title when saved before shows had ids. */
function recentKey(item: Item): string {
  const show = item.kind === "episode" ? (item.show_id ?? item.show_title) : null;
  return show ? `show:${show}` : `item:${item.id}`;
}

/** Upcoming episodes beyond the next few are stored without their descriptions, a large part of a history's size. */
function slimmed(following: Item[]): Item[] {
  return following
    .slice(0, MAX_FOLLOWING)
    .map((item, i) => (i < FULL_FOLLOWING || !item.description ? item : { ...item, description: "" }));
}

/** Whether two entries are for the same show, also when one was saved under its title and the other under its id. */
function sameShow(a: Item, b: Item): boolean {
  if (a.kind !== "episode" || b.kind !== "episode") return false;
  if (a.show_id && b.show_id) return a.show_id === b.show_id;
  return Boolean(a.show_title) && a.show_title === b.show_title;
}

/**
 * One entry per show, newest kept: an entry saved under a show's title joins
 * the entry for the same show under its id, once any entry has that id.
 */
function collapse(recent: Recent[]): Recent[] {
  const idByTitle = new Map<string, string>();
  for (const { item } of recent) if (item.show_id && item.show_title) idByTitle.set(item.show_title, item.show_id);
  const keyOf = ({ item }: Recent) => {
    const id = item.kind === "episode" && !item.show_id && item.show_title ? idByTitle.get(item.show_title) : undefined;
    return id ? `show:${id}` : recentKey(item);
  };
  return [...newest(recent.map((r) => ({ ...r, key: keyOf(r) })), (r) => r.key).values()].sort((a, b) => b.at - a.at);
}

export function canWatchLater(item: Item): boolean {
  return item.kind === "show" || item.kind === "movie";
}

/** Fills in what older saves lack; Watch later used to hold bare items. */
function normalize(saved: Partial<HistoryState> | null | undefined): HistoryState {
  const later = (saved?.later ?? []) as (Later | Item)[];
  return {
    progress: saved?.progress ?? {},
    recent: collapse(saved?.recent ?? []),
    later: later.map((entry) => ("item" in entry ? entry : { item: entry, at: 0 })),
    deleted: saved?.deleted ?? {},
  };
}

/** Per id, the newer of the entries; the first one listed on a tie. */
function newest<T extends { at: number; changed?: number }>(entries: T[], id: (entry: T) => string): Map<string, T> {
  const time = (entry: T) => Math.max(entry.at, entry.changed ?? 0);
  const byId = new Map<string, T>();
  for (const entry of entries) {
    const known = byId.get(id(entry));
    if (!known || time(entry) > time(known)) byId.set(id(entry), entry);
  }
  return byId;
}

/** What was watched and how far, and what is saved for later, kept in the TV's own storage. */
export class WatchHistory {
  private saved: HistoryState;
  private readonly lookedUp: Record<string, number>;
  /** Goes up with every change, so screens can tell when to redraw. */
  version = 0;
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null,
    private readonly now: () => number = Date.now,
  ) {
    this.saved = this.load();
    this.lookedUp = this.loadLookedUp();
  }

  private loadLookedUp(): Record<string, number> {
    try {
      return JSON.parse(this.storage?.getItem(CHECKED_KEY) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  }

  private load(): HistoryState {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) return normalize(JSON.parse(raw) as Partial<HistoryState>);
    } catch {
      // Unreadable storage; start over.
    }
    return normalize(null);
  }

  /** `changed` is false when nothing shown is affected, so screens needn't redraw. */
  private save(changed = true): void {
    if (changed) this.version += 1;
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.saved));
    } catch {
      // Storage full or blocked; the history lasts until the app closes.
    }
    for (const listener of this.listeners) listener();
  }

  /** Told after every change, e.g. to copy it to the Pi. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** A copy of everything, to save elsewhere. */
  state(): HistoryState {
    return JSON.parse(JSON.stringify(this.saved)) as HistoryState;
  }

  /**
   * Takes in another copy of the history, such as the Pi's: per entry the newer
   * one wins, and whatever either copy removed stays removed.
   */
  merge(other: Partial<HistoryState>): void {
    const before = JSON.stringify(this.saved);
    const theirs = normalize(other);
    const deleted = { ...this.saved.deleted };
    for (const [id, at] of Object.entries(theirs.deleted)) deleted[id] = Math.max(at, deleted[id] ?? 0);
    const alive = (id: string, at: number) => (deleted[id] ?? -Infinity) < at;
    const recentAlive = (r: Recent) =>
      [r.key, r.item.show_id && `show:${r.item.show_id}`, r.item.show_title && `show:${r.item.show_title}`].every(
        (key) => !key || alive(`recent:${key}`, r.at),
      );
    const progress = new Map(Object.entries(theirs.progress));
    for (const [id, mine] of Object.entries(this.saved.progress)) {
      const other = progress.get(id);
      if (!other || mine.at >= other.at) progress.set(id, mine);
    }
    const byTime = <T extends { at: number }>(a: T, b: T) => b.at - a.at;
    this.saved = {
      progress: Object.fromEntries([...progress].filter(([id, p]) => alive(`progress:${id}`, p.at))),
      recent: collapse([...this.saved.recent, ...theirs.recent])
        .filter(recentAlive)
        .slice(0, MAX_RECENT),
      later: [...newest([...this.saved.later, ...theirs.later], (l) => l.item.id).values()]
        .filter((l) => alive(`later:${l.item.id}`, l.at))
        .sort(byTime)
        .slice(0, MAX_LATER),
      deleted,
    };
    this.capProgress();
    this.save(JSON.stringify(this.saved) !== before);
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
    const entry: Recent = { key: recentKey(item), ...(done ? this.moveOn(item, following) : { item, following }), at };
    entry.following = slimmed(entry.following);
    const others = this.saved.recent.filter((r) => r.key !== entry.key && !sameShow(r.item, item));
    this.saved.recent = [entry, ...collapse(others)].slice(0, MAX_RECENT);
    if (done) this.finished(item);
    this.prune();
    this.save();
  }

  /** Newest first. */
  recent(): Recent[] {
    return [...this.saved.recent];
  }

  /** What to continue with on a show's page. */
  forShow(show: Pick<Item, "id" | "title">): Recent | null {
    return (
      this.saved.recent.find(
        ({ item }) => item.kind === "episode" && (item.show_id ? item.show_id === show.id : item.show_title === show.title),
      ) ?? null
    );
  }

  /**
   * What the start page should look up to bring stored copies up to date, least
   * recently first. Entries without a description go first: moving on to an
   * upcoming episode leaves one, as those are stored without.
   */
  due(limit: number): Due[] {
    const recent = this.saved.recent.map((r) => ({
      key: `recent:${r.key}`,
      path: r.item.kind === "episode" ? r.item.show_path : r.item.path,
      bare: !r.item.description,
    }));
    const later = this.saved.later.map((l) => ({ key: `later:${l.item.id}`, path: l.item.path, bare: false }));
    const checked = (key: string) => this.lookedUp[key] ?? 0;
    const first = (d: { key: string; bare: boolean }) => (d.bare && !checked(d.key) ? 0 : 1);
    return [...recent, ...later]
      .filter((d): d is typeof d & { path: string } => Boolean(d.path))
      .sort((a, b) => first(a) - first(b) || checked(a.key) - checked(b.key))
      .slice(0, limit)
      .map(({ key, path }) => ({ key, path }));
  }

  /** Notes that a `Due` was looked up, so the others get their turn. */
  checked(key: string): void {
    this.lookedUp[key] = this.now();
    const known = new Set([...this.saved.recent.map((r) => `recent:${r.key}`), ...this.saved.later.map((l) => `later:${l.item.id}`)]);
    for (const old of Object.keys(this.lookedUp)) if (!known.has(old)) delete this.lookedUp[old];
    try {
      this.storage?.setItem(CHECKED_KEY, JSON.stringify(this.lookedUp));
    } catch {
      // Only a schedule; the next start looks things up again.
    }
  }

  /**
   * Brings a show's entry up to date with its page: the episode as SVT has it
   * now, moving on past it if finished, and the episodes that follow, which may
   * include ones that weren't out when it was watched.
   */
  /** Returns the entry's key as a `Due`, which changes when an entry saved under the show's title gets its id. */
  refreshShow(show: Item, seasons: Season[]): string | null {
    const recent = this.forShow(show);
    const fresh = recent && seasons.flatMap((s) => s.episodes).find((e) => e.id === recent.item.id);
    if (!recent || !fresh) return null;
    const following = nextEpisodes(seasons, fresh);
    const next = this.isDone(fresh) ? this.moveOn(fresh, following) : { item: fresh, following };
    next.following = slimmed(next.following);
    if (JSON.stringify(next) !== JSON.stringify({ item: recent.item, following: recent.following })) {
      Object.assign(recent, next, { key: recentKey(next.item), changed: this.now() });
      this.saved.recent = collapse(this.saved.recent);
      this.save();
    }
    return `recent:${recent.key}`;
  }

  /** Replaces the stored copies of a movie or show with `fresh`, as SVT has it now. */
  refreshItem(fresh: Item): void {
    let changed = false;
    const update = <T extends { item: Item; changed?: number }>(entry: T) => {
      if (entry.item.id !== fresh.id || JSON.stringify(entry.item) === JSON.stringify(fresh)) return;
      entry.item = fresh;
      entry.changed = this.now();
      changed = true;
    };
    this.saved.later.forEach(update);
    this.saved.recent.filter((r) => r.key === `item:${fresh.id}`).forEach(update);
    if (changed) this.save();
  }

  /** Finished and not being watched again. */
  private isDone(item: Item): boolean {
    return (this.progress(item)?.finished ?? false) && this.resumeAt(item) === 0;
  }

  /** Takes `item` off the recent list, e.g. after SVT removed it. */
  forget(item: Item): void {
    const gone = this.saved.recent.filter((r) => r.item.id === item.id);
    if (!gone.length) return;
    for (const r of gone) {
      // Also under the show's title and id, as another copy may still file the show under either.
      for (const key of [r.key, r.item.show_id && `show:${r.item.show_id}`, r.item.show_title && `show:${r.item.show_title}`]) {
        if (key) this.saved.deleted[`recent:${key}`] = this.now();
      }
    }
    this.saved.recent = this.saved.recent.filter((r) => r.item.id !== item.id);
    this.save();
  }

  /**
   * Marks videos as watched to the end, or not, without watching them. Marking
   * one seen counts as finishing it, so where it was left is forgotten.
   */
  setSeen(items: Item[], seen: boolean): void {
    const at = this.now();
    for (const item of items) {
      const id = item.video_id;
      if (!id) continue;
      const previous = this.saved.progress[id];
      if (seen) {
        this.saved.progress[id] = { position: 0, duration: previous?.duration ?? item.duration_s ?? 0, finished: true, at };
        this.finished(item);
        const recent = this.saved.recent.find((r) => r.item.id === item.id);
        if (recent) Object.assign(recent, this.moveOn(item, recent.following), { changed: at });
      } else if (previous && previous.position > 0) {
        this.saved.progress[id] = { ...previous, finished: false, at };
      } else if (previous) {
        delete this.saved.progress[id];
        this.saved.deleted[`progress:${id}`] = at;
      }
    }
    this.prune();
    this.save();
  }

  /** After `item` is finished: the next episode, if it can be played. */
  private moveOn(item: Item, following: Item[]): { item: Item; following: Item[] } {
    const next = following[0];
    return next && !next.drm ? { item: next, following: following.slice(1) } : { item, following };
  }

  private finished(item: Item): void {
    if (item.kind === "movie" && this.isLater(item)) this.removeLater(item);
  }

  later(): Item[] {
    return this.saved.later.map((l) => l.item);
  }

  isLater(item: Item): boolean {
    return this.saved.later.some((l) => l.item.id === item.id);
  }

  setLater(item: Item, later: boolean): void {
    if (later && canWatchLater(item)) {
      const rest = this.saved.later.filter((l) => l.item.id !== item.id);
      this.saved.later = [{ item, at: this.now() }, ...rest].slice(0, MAX_LATER);
    } else {
      this.removeLater(item);
    }
    this.save();
  }

  private removeLater(item: Item): void {
    this.saved.later = this.saved.later.filter((l) => l.item.id !== item.id);
    this.saved.deleted[`later:${item.id}`] = this.now();
  }

  /**
   * Only for changes made on this device: devices whose clocks differ would
   * otherwise keep dropping and restoring each other's old removals.
   */
  private prune(): void {
    const oldest = this.now() - KEEP_DELETED_MS;
    for (const [id, at] of Object.entries(this.saved.deleted)) if (at < oldest) delete this.saved.deleted[id];
    this.capProgress();
  }

  private capProgress(): void {
    const entries = Object.entries(this.saved.progress);
    if (entries.length <= MAX_PROGRESS) return;
    entries.sort(([, a], [, b]) => b.at - a.at);
    this.saved.progress = Object.fromEntries(entries.slice(0, MAX_PROGRESS));
  }
}
