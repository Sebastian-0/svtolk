import { classic } from "./classic";
import type { Look, ThumbnailMode } from "./look";
import { svtolk } from "./svtolk";

export const LOOKS: Look[] = [classic, svtolk];

export function lookById(id: string): Look {
  return LOOKS.find((look) => look.id === id) ?? classic;
}

/** Sets the look's stylesheet scope, plus `thumbs-blocky` when its pictures are mosaics. */
export function applyLook(look: Look, thumbnails: ThumbnailMode, root: HTMLElement = document.documentElement): void {
  for (const other of LOOKS) root.classList.remove(other.className);
  root.classList.add(look.className);
  root.classList.toggle("thumbs-blocky", look.thumbnailModes.length > 0 && thumbnails !== "original");
}

export type { Look, Page, PageKind, ThumbnailMode } from "./look";
export { thumbnailsFor } from "./look";
