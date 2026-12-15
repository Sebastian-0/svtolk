/** Mirrors the JSON returned by the Pi backend's /api endpoints. */

export type ItemKind = "show" | "episode" | "movie" | "clip";

export interface Item {
  kind: ItemKind;
  id: string;
  video_id: string | null;
  title: string;
  subtitle: string;
  description: string;
  image_url: string | null;
  drm: boolean;
  path: string;
  duration_s: number | null;
  season: number | null;
  episode: number | null;
  show_title: string | null;
  /** Episodes only: the show's path, for its details page. */
  show_path?: string | null;
  /** Episodes only: SVT's id for the show, which stays when the show is renamed. */
  show_id?: string | null;
  /** Set only while the item hasn't aired yet. */
  available_from?: string | null;
  /** Episodes only: the second the end credits start. */
  credits_at?: number | null;
  /** Episodes only, when SVT marks one: the intro's span in seconds. */
  intro_start?: number | null;
  intro_end?: number | null;
  /** Shows only: how many episodes can be watched now. */
  episode_count?: number | null;
  /** Shows only: when the next episode arrives, if one is on the way. */
  next_episode_at?: string | null;
}

export interface Row {
  name: string;
  items: Item[];
}

export interface Category {
  id: string;
  name: string;
  image_url: string | null;
}

export interface Season {
  name: string;
  episodes: Item[];
}

export interface Details {
  item: Item;
  seasons: Season[];
  /** Type and year, e.g. "Brittisk dramaserie · 2008"; may be empty. */
  kicker?: string;
}

export interface Language {
  code: string;
  name: string;
  native_name: string;
}

export interface ServerConfig {
  default_language: string;
  languages: Language[];
}

export interface Playback {
  video_id: string;
  title: string;
  episode_title: string;
  stream_url: string | null;
  drm: boolean;
  live: boolean;
  has_subtitles: boolean;
  duration_s: number;
}

export interface CatalogTranslations {
  translations: Record<string, string>;
  /** How many of the texts are still being translated; ask again for those. */
  pending: number;
  error: string | null;
}

export type SubtitleState = "idle" | "translating" | "done" | "failed" | "unavailable";

/** Why a translation failed: config (key or model), service, source (SVT) or internal. */
export type ErrorKind = "config" | "service" | "source" | "internal";

export interface Cue {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface SubtitleStatus {
  video_id: string;
  language: string;
  state: SubtitleState;
  total: number;
  translated: number;
  error: string | null;
  error_kind?: ErrorKind | null;
  cues: Cue[];
}

/** A profile's saved state on the Pi; the app's own document, kept with a revision number. */
export interface ProfileState {
  /** 0 until first saved. */
  revision: number;
  state: Record<string, unknown> | null;
}
