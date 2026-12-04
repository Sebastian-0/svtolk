import type { Category, Item } from "../api/types";
import { formatAirTime, formatDuration, h } from "./dom";

export interface CardModel {
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  /** Shown greyed out with this reason, e.g. "DRM". Still focusable. */
  blockedReason?: string;
  upcoming?: boolean;
  variant?: "poster" | "menu";
}

export const DRM_LABEL = "DRM";
export const UPCOMING_LABEL = "Upcoming";

export function airsAt(item: Item, now: Date = new Date()): Date | null {
  const when = item.available_from ? new Date(item.available_from) : null;
  return when && when.getTime() > now.getTime() ? when : null;
}

export function itemCard(item: Item, imageUrl: string | null = item.image_url): CardModel {
  const airs = airsAt(item);
  const lead = airs ? `Airs ${formatAirTime(airs)}` : item.subtitle;
  const parts = [lead, formatDuration(item.duration_s)].filter(Boolean);
  return {
    title: item.title,
    subtitle: parts.join(" · "),
    imageUrl,
    blockedReason: item.drm ? DRM_LABEL : airs ? UPCOMING_LABEL : undefined,
    upcoming: airs !== null && !item.drm,
  };
}

export function categoryCard(category: Category, imageUrl: string | null = category.image_url): CardModel {
  return { title: category.name, imageUrl };
}

export function menuCard(title: string): CardModel {
  return { title, variant: "menu" };
}

export function renderCard(model: CardModel): HTMLElement {
  const blocked = model.blockedReason !== undefined;
  const classes = ["card", model.variant === "menu" ? "card--menu" : "card--poster"];
  if (blocked) classes.push("card--blocked");
  if (model.upcoming) classes.push("card--upcoming");
  const image =
    model.variant === "menu"
      ? null
      : h(
          "div",
          { class: "card__image" },
          model.imageUrl ? h("img", { attrs: { src: model.imageUrl, alt: "", loading: "lazy" } }) : null,
          blocked ? h("span", { class: "card__badge", text: model.blockedReason }) : null,
        );
  return h(
    "div",
    { class: classes.join(" "), attrs: blocked ? { "aria-disabled": "true" } : {} },
    image,
    h("div", { class: "card__title", text: model.title }),
    model.subtitle ? h("div", { class: "card__subtitle", text: model.subtitle }) : null,
  );
}
