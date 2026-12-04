import type { AppContext } from "../app";
import type { Item } from "../api/types";
import type { CatalogTranslator } from "../catalog/translator";
import type { Page } from "../looks/look";
import type { Action } from "../input/keys";
import { airsAt, type CardModel, itemCard } from "../ui/card";
import { formatAirTime, formatDuration, t } from "../i18n";
import { h } from "../ui/dom";
import { RowsBrowser } from "../ui/rows";
import type { View } from "../ui/router";

export interface Entry {
  card: CardModel;
  select(): void;
  /** SVT's title, translated in the caption while the card is focused. */
  caption?: string;
}

export interface EntryRow {
  title?: string;
  entries: Entry[];
  fixed?: boolean;
}

export function itemEntry(ctx: AppContext, item: Item): Entry {
  return { card: itemCard(item, ctx.image(item.image_url)), select: () => ctx.openItem(item), caption: item.title };
}

export function episodeEntry(ctx: AppContext, item: Item): Entry {
  const number =
    item.episode !== null && !item.title.includes(`Avsnitt ${item.episode}`) ? t("episode", { n: item.episode }) : "";
  const airs = airsAt(item);
  const lead = airs ? t("airs", { when: formatAirTime(airs) }) : "";
  const subtitle = [lead, number, formatDuration(item.duration_s)].filter(Boolean).join(" · ");
  const card = { ...itemCard(item, ctx.image(item.image_url)), svtSubtitle: undefined, subtitle };
  return { card, select: () => ctx.openItem(item), caption: item.title };
}

/** Loads rows of entries and lets the remote browse them. Most screens are one of these. */
export class BrowseView implements View {
  readonly element: HTMLElement;
  readonly page?: Page;
  private readonly browser: RowsBrowser;
  private readonly status: HTMLElement;
  private readonly caption: HTMLElement;
  private rows: EntryRow[] = [];
  private focused: Entry | undefined;
  private loaded = false;
  /** Settles once the first load has finished, successfully or not. */
  readonly firstLoad: Promise<void>;
  private settleFirstLoad: () => void = () => undefined;

  constructor(
    private readonly load: () => Promise<EntryRow[]>,
    options: {
      title?: string;
      /** The title is SVT's name for a heading, like a category, and gets translated. */
      svtTitle?: boolean;
      header?: HTMLElement;
      className?: string;
      page?: Page;
      grid?: boolean;
      catalog?: CatalogTranslator;
    } = {},
  ) {
    this.page = options.page;
    this.firstLoad = new Promise((resolve) => (this.settleFirstLoad = resolve));
    this.status = h("p", { class: "status", text: t("loading") });
    const catalog = options.catalog;
    const header =
      options.header ?? (options.title ? h("h1", { class: "page-title", text: options.title }) : null);
    if (header && options.title && options.svtTitle && catalog) catalog.bind(header, options.title);
    this.caption = h("p", { class: "caption" });
    this.caption.hidden = true;
    this.browser = new RowsBrowser((row, col) => this.rows[row]?.entries[col]?.select(), header, {
      grid: options.grid,
      svtText: catalog ? (element, text) => catalog.bind(element, text) : undefined,
      onFocus: catalog ? (row, col) => this.showCaption(catalog, row, col) : undefined,
    });
    this.element = h(
      "div",
      { class: `view ${options.className ?? ""}` },
      this.browser.element,
      this.status,
      this.caption,
    );
  }

  onShow(): void {
    if (!this.loaded) void this.reload();
  }

  async reload(): Promise<void> {
    this.loaded = true;
    this.status.hidden = false;
    this.status.textContent = t("loading");
    try {
      this.rows = (await this.load()).filter((row) => row.entries.length > 0);
      this.browser.setRows(this.rows.map((row) => ({ title: row.title, cards: row.entries.map((e) => e.card), fixed: row.fixed })));
      this.status.hidden = this.rows.length > 0;
      this.status.textContent = t("nothingHere");
    } catch (e) {
      this.loaded = false;
      this.status.textContent = t("loadFailed", { error: e instanceof Error ? e.message : String(e) });
    }
    this.settleFirstLoad();
  }

  /** Shows the focused card's title in the menu language, when it differs from SVT's. */
  private showCaption(catalog: CatalogTranslator, row: number, col: number): void {
    const entry = this.rows[row]?.entries[col];
    if (entry === this.focused) return;
    this.focused = entry;
    this.caption.hidden = true;
    const source = entry?.caption;
    if (!source) return;
    catalog.prefetch(this.rows[row].entries.map((e) => e.caption ?? ""));
    catalog.whenTranslated(source, (translation) => {
      if (this.focused !== entry) return;
      this.caption.textContent = translation;
      this.caption.hidden = false;
    });
  }

  onAction(action: Action): boolean {
    if (action === "enter" && !this.loaded) {
      void this.reload();
      return true;
    }
    return this.browser.onAction(action);
  }
}
