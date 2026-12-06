import type { AppContext } from "../app";
import type { Item } from "../api/types";
import type { CatalogTranslator } from "../catalog/translator";
import type { Page } from "../looks/look";
import type { Action } from "../input/keys";
import { airsAt, type CardModel, itemCard } from "../ui/card";
import { formatAirTime, formatDuration, t } from "../i18n";
import { h } from "../ui/dom";
import { InfoPanel } from "../ui/infoPanel";
import { RowsBrowser } from "../ui/rows";
import type { View } from "../ui/router";
import { isTouch } from "../input/touch";

export interface Entry {
  card: CardModel;
  select(): void;
  /** Described in the info panel while the card is focused. */
  item?: Item;
}

export interface EntryRow {
  title?: string;
  entries: Entry[];
  fixed?: boolean;
}

export function itemEntry(ctx: AppContext, item: Item): Entry {
  return { card: itemCard(item, ctx.image(item.image_url)), select: () => ctx.openItem(item), item };
}

export function episodeEntry(ctx: AppContext, item: Item, following: Item[] = []): Entry {
  const number =
    item.episode !== null && !item.title.includes(`Avsnitt ${item.episode}`) ? t("episode", { n: item.episode }) : "";
  const airs = airsAt(item);
  const lead = airs ? t("airs", { when: formatAirTime(airs) }) : "";
  const subtitle = [lead, number, formatDuration(item.duration_s)].filter(Boolean).join(" · ");
  const card = { ...itemCard(item, ctx.image(item.image_url)), svtSubtitle: undefined, subtitle };
  return { card, select: () => ctx.openItem(item, following), item };
}

/** Loads rows of entries and lets the remote browse them. Most screens are one of these. */
export class BrowseView implements View {
  readonly element: HTMLElement;
  readonly page?: Page;
  private readonly browser: RowsBrowser;
  private readonly status: HTMLElement;
  private readonly info: InfoPanel | null;
  private rows: EntryRow[] = [];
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
      /** The header is focused first and can be returned to, as on a show's page. */
      headerStop?: boolean;
      catalog?: CatalogTranslator;
    } = {},
  ) {
    this.page = options.page;
    this.firstLoad = new Promise((resolve) => (this.settleFirstLoad = resolve));
    this.status = h("p", { class: "status", text: t("loading") });
    this.status.addEventListener("click", () => {
      if (!this.loaded) void this.reload();
    });
    const catalog = options.catalog;
    const header =
      options.header ?? (options.title ? h("h1", { class: "page-title", text: options.title }) : null);
    if (header && options.title && options.svtTitle && catalog) catalog.bind(header, options.title);
    this.info = catalog ? new InfoPanel(catalog) : null;
    const info = this.info;
    if (info && typeof ResizeObserver === "function") {
      new ResizeObserver(() => this.browser.relayout()).observe(info.element);
    }
    this.browser = new RowsBrowser((row, col) => this.rows[row]?.entries[col]?.select(), header, {
      grid: options.grid,
      svtText: catalog ? (element, text) => catalog.bind(element, text) : undefined,
      onFocus: catalog ? (row, col) => this.describe(catalog, row, col) : undefined,
      opensOnFirstTap: (row, col) => !this.rows[row]?.entries[col]?.item,
      coveredBelow: () => this.coveredByInfo(),
      headerStop: options.headerStop,
      onHeaderFocus: () => this.info?.show(null),
    });
    this.element = h(
      "div",
      { class: `view ${options.className ?? ""}` },
      this.browser.element,
      this.status,
      this.info?.element ?? null,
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
      const error = e instanceof Error ? e.message : String(e);
      this.status.textContent = t(isTouch() ? "loadFailedTap" : "loadFailed", { error });
    }
    this.settleFirstLoad();
  }

  private coveredByInfo(): number {
    const panel = this.info?.element;
    if (!panel || panel.hidden) return 0;
    const gap = 16;
    return Math.max(0, this.browser.element.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + gap);
  }

  private describe(catalog: CatalogTranslator, row: number, col: number): void {
    const entries = this.rows[row]?.entries ?? [];
    this.info?.show(entries[col]?.item ?? null);
    const next = entries.slice(col + 1, col + 2).flatMap((e) => (e.item ? [e.item.title, e.item.description] : []));
    catalog.prefetch(next);
  }

  onAction(action: Action): boolean {
    if (action === "enter" && !this.loaded) {
      void this.reload();
      return true;
    }
    return this.browser.onAction(action);
  }
}
