import type { ApiClient } from "../api/client";
import type { MessageKey } from "../i18n";
import type { Settings } from "../settings";

/** The screens a look may decorate, e.g. with a Text-TV page number. */
export type PageKind = "home" | "categories" | "category" | "search" | "show" | "settings" | "player";

export interface Page {
  kind: PageKind;
  title: string;
  /** Stable id for pages of one kind, such as a show's SVT id. */
  id?: string;
}

export type ThumbnailMode = "original" | "pixel" | "teletext";

export interface Choice<T extends string> {
  value: T;
  label: MessageKey;
}

export interface LookContext {
  api: Pick<ApiClient, "thumbnailUrl">;
  settings(): Settings;
}

/** A swappable visual style: a stylesheet scope (its class on <html>) plus optional extras. */
export interface Look {
  id: string;
  name: MessageKey;
  className: string;
  /** Thumbnail styles this look offers in Settings; empty means it only shows originals. */
  thumbnailModes: Choice<ThumbnailMode>[];
  /** Used until another of its thumbnail styles is picked in Settings. */
  defaultThumbnails: ThumbnailMode;
  /** The picture to show for an SVT image, possibly transformed by the Pi. */
  image(src: string | null, ctx: LookContext): string | null;
  /** A bar drawn above a screen, or null for none. */
  pageBar(page: Page): HTMLElement | null;
  /** The look's own picture for an SVT category, or null to use SVT's photo. */
  categoryIcon(categoryId: string): string | null;
  /** The app's name as shown at the top of the home screen. */
  brand(): HTMLElement;
  /** Shown over everything while the home screen loads at start-up. */
  splash(): HTMLElement;
}

/** The thumbnail style in use: the one picked in Settings if the look offers it, else the look's default. */
export function thumbnailsFor(look: Look, settings: Pick<Settings, "thumbnails">): ThumbnailMode {
  const picked = settings.thumbnails;
  return picked && look.thumbnailModes.some((mode) => mode.value === picked) ? picked : look.defaultThumbnails;
}
