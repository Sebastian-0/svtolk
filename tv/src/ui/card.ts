import type { Category, Item } from "../api/types";
import { formatAirTime, formatDuration, t } from "../i18n";
import { h } from "./dom";

/** Puts text from SVT into an element, possibly translated later. */
export type SvtText = (element: HTMLElement, text: string) => void;

export const plainText: SvtText = (element, text) => {
  element.textContent = text;
};

export interface CardModel {
  title: string;
  /** The title is SVT's name for a heading, like a category, and gets translated in place. */
  translateTitle?: boolean;
  /** SVT's description, shown first in the subtitle line. */
  svtSubtitle?: string;
  /** The app's own details, such as the length. */
  subtitle?: string;
  imageUrl?: string | null;
  /** Shown greyed out with this reason, e.g. "DRM". Still focusable. */
  blockedReason?: string;
  upcoming?: boolean;
  variant?: "poster" | "menu";
  /** How much has been watched, 0–1, drawn as a line along the picture's bottom. */
  progress?: number;
  /** Watched to the end before. */
  seen?: boolean;
}

export const DRM_LABEL = "DRM";

export function airsAt(item: Item, now: Date = new Date()): Date | null {
  const when = item.available_from ? new Date(item.available_from) : null;
  return when && when.getTime() > now.getTime() ? when : null;
}

const BLURB_MAX = 140;

/** The start of a description, short enough for a card's one line and cheap to translate. */
export function blurb(text: string): string {
  const first = text.trim().split(/\n/)[0].trim();
  if (first.length <= BLURB_MAX) return first;
  const cut = first.slice(0, BLURB_MAX);
  const sentence = cut.search(/[.!?](?=\s)[^.!?]*$/);
  if (sentence > 40) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(" ")).trimEnd()}…`;
}

export function itemCard(item: Item, imageUrl: string | null = item.image_url): CardModel {
  const airs = airsAt(item);
  const lead = airs ? t("airs", { when: formatAirTime(airs) }) : "";
  const parts = [lead, formatDuration(item.duration_s)].filter(Boolean);
  return {
    title: item.title,
    svtSubtitle: airs ? undefined : blurb(item.subtitle) || undefined,
    subtitle: parts.join(" · "),
    imageUrl,
    blockedReason: item.drm ? DRM_LABEL : airs ? t("upcoming") : undefined,
    upcoming: airs !== null && !item.drm,
  };
}

export function categoryCard(category: Category, imageUrl: string | null = category.image_url): CardModel {
  return { title: category.name, translateTitle: true, imageUrl };
}

export function menuCard(title: string): CardModel {
  return { title, variant: "menu" };
}

export function renderCard(model: CardModel, svtText: SvtText = plainText): HTMLElement {
  const blocked = model.blockedReason !== undefined;
  const classes = ["card", model.variant === "menu" ? "card--menu" : "card--poster"];
  if (blocked) classes.push("card--blocked");
  if (model.upcoming) classes.push("card--upcoming");
  if (model.seen) classes.push("card--seen");
  const image =
    model.variant === "menu"
      ? null
      : h(
          "div",
          { class: "card__image" },
          model.imageUrl ? h("img", { attrs: { src: model.imageUrl, alt: "", loading: "lazy" } }) : null,
          blocked ? h("span", { class: "card__badge", text: model.blockedReason }) : null,
          model.seen ? h("span", { class: "card__seen", text: `✓ ${t("seen")}` }) : null,
          model.progress ? progressLine(model.progress) : null,
        );
  const title = h("div", { class: "card__title", text: model.title });
  if (model.translateTitle) svtText(title, model.title);
  let subtitle: HTMLElement | null = null;
  if (model.svtSubtitle || model.subtitle) {
    subtitle = h("div", { class: "card__subtitle" });
    if (model.svtSubtitle) {
      const svt = h("span", { class: "card__svt" });
      svtText(svt, model.svtSubtitle);
      subtitle.append(svt);
    }
    if (model.subtitle) subtitle.append(model.svtSubtitle ? ` · ${model.subtitle}` : model.subtitle);
  }
  return h(
    "div",
    { class: classes.join(" "), attrs: blocked ? { "aria-disabled": "true" } : {} },
    image,
    title,
    subtitle,
  );
}

function progressLine(share: number): HTMLElement {
  const fill = h("div", { class: "card__progress-fill" });
  fill.style.width = `${Math.round(share * 100)}%`;
  return h("div", { class: "card__progress" }, fill);
}
