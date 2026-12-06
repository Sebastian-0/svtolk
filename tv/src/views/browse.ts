import type { AppContext } from "../app";
import type { Item } from "../api/types";
import type { WatchHistory } from "../history";
import type { CatalogTranslator } from "../catalog/translator";
import type { Page } from "../looks/look";
import type { Action } from "../input/keys";
import { airsAt, type CardModel, itemCard } from "../ui/card";
import { formatAirTime, formatDuration, t } from "../i18n";
import { h } from "../ui/dom";
import { InfoPanel } from "../ui/infoPanel";
import { ActionMenu, type MenuChoice } from "../ui/actionMenu";
import { RowsBrowser } from "../ui/rows";
import type { View } from "../ui/router";
import { isTouch } from "../input/touch";
import { itemActions } from "./itemActions";

export interface Entry {
  card: CardModel;
  select(): void;
  /** Described in the info panel while the card is focused. */
  item?: Item;
  /** What holding OK on the card offers. */
  actions?: () => MenuChoice[][];
  /** Keeps focus on the card when redrawn with another item, as a show's Recently watched card is. */
  key?: string;
}

export interface EntryRow {
  title?: string;
  /** The title is the app's own text rather than SVT's, so it isn't translated. */
  ownTitle?: boolean;
  entries: Entry[];
  fixed?: boolean;
}

export function itemEntry(ctx: AppContext, item: Item): Entry {
  const card = { ...itemCard(item, ctx.image(item.image_url)), ...ctx.history.marks(item) };
  const open = (fromStart: boolean) => ctx.openItem(item, [], fromStart);
  return { card, select: () => open(false), item, actions: () => itemActions(ctx, item, { open }) };
}

/** `following` is worked out when the episode is opened, as for a long show it is most of the show. */
export function episodeEntry(ctx: AppContext, item: Item, following: () => Item[] = () => []): Entry {
  const number =
    item.episode !== null && !item.title.includes(`Avsnitt ${item.episode}`) ? t("episode", { n: item.episode }) : "";
  const airs = airsAt(item);
  const lead = airs ? t("airs", { when: formatAirTime(airs) }) : "";
  const subtitle = [lead, number, formatDuration(item.duration_s)].filter(Boolean).join(" · ");
  const card = { ...itemCard(item, ctx.image(item.image_url)), svtSubtitle: undefined, subtitle, ...ctx.history.marks(item) };
  const open = (fromStart: boolean) => ctx.openItem(item, following(), fromStart);
  return { card, select: () => open(false), item, actions: () => itemActions(ctx, item, { inShow: true, open }) };
}

function entryKey(entry: Entry): string | undefined {
  return entry.key ?? entry.item?.id;
}

/** Loads rows of entries and lets the remote browse them. Most screens are one of these. */
export class BrowseView implements View {
  readonly element: HTMLElement;
  readonly page?: Page;
  private readonly browser: RowsBrowser;
  private readonly status: HTMLElement;
  private readonly info: InfoPanel | null;
  private readonly menu = new ActionMenu(() => this.refresh());
  private readonly headerActions?: () => { title: string; choices: MenuChoice[][] } | null;
  /** As loaded, before `compose`. */
  private loadedRows: EntryRow[] = [];
  private rows: EntryRow[] = [];
  private loaded = false;
  private historyVersion = -1;
  private readonly compose: (rows: EntryRow[]) => EntryRow[];
  private readonly history?: WatchHistory;
  private readonly enterAt?: (rows: EntryRow[]) => { row: number; col: number } | null;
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
      /** OK on the header; returns true when it was used. */
      onHeaderEnter?: () => boolean;
      /** What holding OK on the header offers. */
      headerActions?: () => { title: string; choices: MenuChoice[][] } | null;
      /** Where Down from the header lands. */
      enterAt?: (rows: EntryRow[]) => { row: number; col: number } | null;
      catalog?: CatalogTranslator;
      /** Cards show what was watched, and are redrawn when that changes. */
      history?: WatchHistory;
      /** Adds rows that come from the watch history, around the loaded ones. */
      compose?: (rows: EntryRow[]) => EntryRow[];
    } = {},
  ) {
    this.page = options.page;
    this.history = options.history;
    this.compose = options.compose ?? ((rows) => rows);
    this.enterAt = options.enterAt;
    this.headerActions = options.headerActions;
    this.firstLoad = new Promise((resolve) => (this.settleFirstLoad = resolve));
    this.status = h("p", { class: "status", text: t("loading") });
    this.status.addEventListener("click", () => {
      if (!this.loaded) void this.reload();
    });
    const catalog = options.catalog;
    const header =
      options.header ?? (options.title ? h("h1", { class: "page-title", text: options.title }) : null);
    if (header && options.title && options.svtTitle && catalog) catalog.bind(header, options.title);
    this.info = catalog ? new InfoPanel(catalog, isTouch() ? "" : t("holdForMore")) : null;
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
      onHeaderEnter: options.onHeaderEnter,
      onHold: () => this.openMenu(),
    });
    this.element = h(
      "div",
      { class: `view ${options.className ?? ""}` },
      this.browser.element,
      this.status,
      this.info?.element ?? null,
      this.menu.element,
    );
  }

  onShow(): void {
    if (!this.loaded) void this.reload();
    else this.refresh();
  }

  /** Redraws the cards if what was watched changed. */
  refresh(): void {
    if (this.history && this.history.version !== this.historyVersion) this.show();
  }

  wantsHold(): boolean {
    return !this.menu.isOpen && this.menuFor() !== null;
  }

  private menuFor(): { title: string; choices: MenuChoice[][] } | null {
    const position = this.browser.position;
    if (!position) return this.loaded ? (this.headerActions?.() ?? null) : null;
    const entry = this.rows[position.row]?.entries[position.col];
    const choices = entry?.actions?.() ?? [];
    return choices.some((group) => group.length) ? { title: entry?.item?.title ?? entry?.card.title ?? "", choices } : null;
  }

  private openMenu(): boolean {
    const menu = this.menuFor();
    if (menu) this.menu.open(menu.title, menu.choices);
    return menu !== null;
  }

  async reload(): Promise<void> {
    this.loaded = true;
    this.status.hidden = false;
    this.status.textContent = t("loading");
    try {
      this.loadedRows = await this.load();
      this.show();
      this.status.hidden = this.rows.length > 0;
      this.status.textContent = t("nothingHere");
    } catch (e) {
      this.loaded = false;
      const error = e instanceof Error ? e.message : String(e);
      this.status.textContent = t(isTouch() ? "loadFailedTap" : "loadFailed", { error });
    }
    this.settleFirstLoad();
  }

  /** Puts the rows on screen, keeping focus on the same card where it is still there. */
  private show(): void {
    const focused = this.focusedItem();
    this.historyVersion = this.history?.version ?? -1;
    const history = this.history;
    this.rows = this.compose(this.loadedRows)
      .map((row) => ({
        ...row,
        entries: history
          ? row.entries.map((e) => (e.item ? { ...e, card: { ...e.card, ...history.marks(e.item) } } : e))
          : row.entries,
      }))
      .filter((row) => row.entries.length > 0);
    this.browser.setRows(this.rows.map((row) => ({ title: row.title, cards: row.entries.map((e) => e.card), fixed: row.fixed, ownTitle: row.ownTitle })));
    const target = this.enterAt?.(this.rows);
    if (target) this.browser.enterAt(target.row, target.col);
    if (focused) this.refocus(focused);
  }

  private focusedItem(): { row: number; title?: string; key: string } | null {
    const position = this.browser.position;
    const entry = position && this.rows[position.row]?.entries[position.col];
    const key = entry ? entryKey(entry) : undefined;
    return position && key ? { row: position.row, title: this.rows[position.row].title, key } : null;
  }

  /**
   * Back in the same row, found by its title if rows were added above it: on the
   * same card, or at the row's start when that is gone, as in the recent row.
   */
  private refocus(focused: { row: number; title?: string; key: string }): void {
    const titled = focused.title === undefined ? -1 : this.rows.findIndex((r) => r.title === focused.title);
    const row = titled >= 0 ? titled : focused.row;
    const col = this.rows[row]?.entries.findIndex((e) => entryKey(e) === focused.key) ?? -1;
    this.browser.focus(row, Math.max(col, 0));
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
    if (this.menu.isOpen) return this.menu.onAction(action);
    if (action === "menu") return this.openMenu();
    if (action === "enter" && !this.loaded) {
      void this.reload();
      return true;
    }
    return this.browser.onAction(action);
  }
}
