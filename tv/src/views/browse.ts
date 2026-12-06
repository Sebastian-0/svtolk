import type { AppContext } from "../app";
import type { Item } from "../api/types";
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
}

export interface EntryRow {
  title?: string;
  entries: Entry[];
  fixed?: boolean;
}

export function itemEntry(ctx: AppContext, item: Item): Entry {
  return { card: itemCard(item, ctx.image(item.image_url)), select: () => ctx.openItem(item) };
}

export function episodeEntry(ctx: AppContext, item: Item): Entry {
  const number =
    item.episode !== null && !item.title.includes(`Avsnitt ${item.episode}`) ? t("episode", { n: item.episode }) : "";
  const airs = airsAt(item);
  const lead = airs ? t("airs", { when: formatAirTime(airs) }) : "";
  const subtitle = [lead, number, formatDuration(item.duration_s)].filter(Boolean).join(" · ");
  const card = { ...itemCard(item, ctx.image(item.image_url)), subtitle };
  return { card, select: () => ctx.openItem(item) };
}

/** Loads rows of entries and lets the remote browse them. Most screens are one of these. */
export class BrowseView implements View {
  readonly element: HTMLElement;
  readonly page?: Page;
  private readonly browser: RowsBrowser;
  private readonly status: HTMLElement;
  private rows: EntryRow[] = [];
  private loaded = false;
  /** Settles once the first load has finished, successfully or not. */
  readonly firstLoad: Promise<void>;
  private settleFirstLoad: () => void = () => undefined;

  constructor(
    private readonly load: () => Promise<EntryRow[]>,
    options: { title?: string; header?: HTMLElement; className?: string; page?: Page; grid?: boolean } = {},
  ) {
    this.page = options.page;
    this.firstLoad = new Promise((resolve) => (this.settleFirstLoad = resolve));
    this.status = h("p", { class: "status", text: t("loading") });
    const header =
      options.header ?? (options.title ? h("h1", { class: "page-title", text: options.title }) : null);
    this.browser = new RowsBrowser((row, col) => this.rows[row]?.entries[col]?.select(), header, {
      grid: options.grid,
    });
    this.element = h("div", { class: `view ${options.className ?? ""}` }, this.browser.element, this.status);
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

  onAction(action: Action): boolean {
    if (action === "enter" && !this.loaded) {
      void this.reload();
      return true;
    }
    return this.browser.onAction(action);
  }
}
