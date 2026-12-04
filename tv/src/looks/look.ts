import type { ApiClient } from "../api/client";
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
  label: string;
}

export interface LookContext {
  api: Pick<ApiClient, "thumbnailUrl">;
  settings(): Settings;
}

/** A swappable visual style: a stylesheet scope (its class on <html>) plus optional extras. */
export interface Look {
  id: string;
  name: string;
  /** The app's name on the home screen. */
  appName: string;
  className: string;
  /** Thumbnail styles this look offers in Settings; empty means it only shows originals. */
  thumbnailModes: Choice<ThumbnailMode>[];
  /** The picture to show for an SVT image, possibly transformed by the Pi. */
  image(src: string | null, ctx: LookContext): string | null;
  /** A bar drawn above a screen, or null for none. */
  pageBar(page: Page): HTMLElement | null;
  /** The look's own picture for an SVT category, or null to use SVT's photo. */
  categoryIcon(categoryId: string): string | null;
}
