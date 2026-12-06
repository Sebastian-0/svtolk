import type { Item } from "../api/types";
import type { CatalogTranslator } from "../catalog/translator";
import { formatAirTime, formatDuration, t } from "../i18n";
import { airsAt } from "./card";
import { h } from "./dom";

type ChipKind = "drm" | "upcoming" | "series" | "plain" | "translating";

/** The focused item's title, status and synopsis, in the menu language when translated. */
export class InfoPanel {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly translatedTitle: HTMLElement;
  private readonly chips: HTMLElement;
  private readonly synopsis: HTMLElement;
  private current: Item | null = null;
  private waiting = 0;
  private shown = 0;
  private translating: HTMLElement | null = null;

  /** `hint` is a line at the bottom, e.g. how to open the item's menu. */
  constructor(
    private readonly catalog: CatalogTranslator,
    hint = "",
  ) {
    this.title = h("span", { class: "info__title" });
    this.translatedTitle = h("span", { class: "info__translated" });
    this.chips = h("span", { class: "info__chips" });
    this.synopsis = h("p", { class: "info__synopsis" });
    this.element = h(
      "section",
      { class: "info" },
      h("div", { class: "info__head" }, this.title, this.translatedTitle, this.chips),
      this.synopsis,
      hint ? h("p", { class: "info__hint", text: hint }) : null,
    );
    this.element.hidden = true;
  }

  show(item: Item | null): void {
    if (item === this.current) return;
    this.current = item;
    this.element.hidden = item === null;
    if (!item) return;
    this.title.textContent = item.title;
    this.translatedTitle.hidden = true;
    this.chips.replaceChildren(...chipsFor(item).map(([kind, text]) => chip(kind, text)));
    this.translating = chip("translating", t("translating"));
    this.translating.hidden = true;
    this.chips.append(this.translating);
    this.synopsis.textContent = this.catalog.get(item.description) ?? item.description;
    this.synopsis.hidden = !item.description.trim();
    this.waiting = 0;
    this.shown += 1;
    this.follow(item, item.title, (translation) => {
      this.translatedTitle.textContent = translation;
      this.translatedTitle.hidden = false;
    });
    this.follow(item, item.description, (translation) => (this.synopsis.textContent = translation));
    this.catalog.prioritize([item.title, item.description]);
  }

  /** Applies `source`'s translation while `item` is still shown, with "Translating…" until then. */
  private follow(item: Item, source: string, apply: (translation: string) => void): void {
    const shown = this.shown;
    const isCurrent = () => this.current === item && this.shown === shown;
    let counted = false;
    const settle = () => {
      if (!counted || !isCurrent()) return;
      counted = false;
      this.waiting -= 1;
      if (this.translating) this.translating.hidden = this.waiting === 0;
    };
    const coming = this.catalog.whenTranslated(
      source,
      (translation) => {
        if (isCurrent()) apply(translation);
        settle();
      },
      settle,
    );
    if (coming) {
      counted = true;
      this.waiting += 1;
    }
    if (this.translating) this.translating.hidden = this.waiting === 0;
  }
}

function chipsFor(item: Item): [ChipKind, string][] {
  const chips: [ChipKind, string][] = [];
  if (item.kind === "show") {
    const count = item.episode_count;
    const label = !count ? t("series") : count === 1 ? t("seriesOneEpisode") : t("seriesEpisodes", { n: count });
    chips.push(["series", label]);
    const next = item.next_episode_at ? new Date(item.next_episode_at) : null;
    if (next && next.getTime() > Date.now()) chips.push(["upcoming", t("newEpisode", { when: formatAirTime(next) })]);
  }
  const airs = airsAt(item);
  if (item.drm) chips.push(["drm", t("drmChip")]);
  else if (airs) chips.push(["upcoming", t("airs", { when: formatAirTime(airs) })]);
  if (item.episode !== null && !item.title.includes(`Avsnitt ${item.episode}`)) {
    chips.push(["plain", t("episode", { n: item.episode })]);
  }
  const length = formatDuration(item.duration_s);
  if (length) chips.push(["plain", length]);
  return chips;
}

function chip(kind: ChipKind, text: string): HTMLElement {
  return h("span", { class: `info__chip info__chip--${kind}`, text });
}
