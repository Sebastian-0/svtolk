import type { AppContext } from "../app";
import type { Item } from "../api/types";
import type { Action } from "../input/keys";
import { itemCard } from "../ui/card";
import { h } from "../ui/dom";
import { InfoPanel } from "../ui/infoPanel";
import { ActionMenu } from "../ui/actionMenu";
import { isTouch } from "../input/touch";
import { itemActions } from "./itemActions";
import { RowsBrowser } from "../ui/rows";
import type { View } from "../ui/router";
import { t } from "../i18n";

const COLUMNS = 5;
const DEBOUNCE_MS = 600;

/** A text field (the TV shows its own keyboard) above a grid of results. */
export class SearchView implements View {
  readonly element: HTMLElement;
  readonly page = { kind: "search", title: t("search") } as const;
  readonly input: HTMLInputElement;
  private readonly results: RowsBrowser;
  private readonly status: HTMLElement;
  private readonly info: InfoPanel;
  private readonly menu = new ActionMenu(() => this.onShow());
  private items: Item[] = [];
  private inResults = false;
  private opened = false;
  /** The query whose results are on screen. */
  private shownQuery = "";
  private timer: number | undefined;
  private generation = 0;
  private historyVersion = -1;

  constructor(
    private readonly ctx: AppContext,
    private readonly debounceMs = DEBOUNCE_MS,
  ) {
    this.input = h("input", { class: "search__input", attrs: { type: "search", placeholder: t("searchPlaceholder") } });
    this.status = h("p", { class: "status", text: t("typeToSearch") });
    this.info = new InfoPanel(ctx.catalog, isTouch() ? "" : t("holdForMore"));
    this.results = new RowsBrowser(
      (row, col) => {
        const item = this.items[row * COLUMNS + col];
        if (item) this.ctx.openItem(item);
      },
      null,
      {
        svtText: (element, text) => ctx.catalog.bind(element, text),
        onFocus: (row, col) => this.info.show(this.inResults ? (this.items[row * COLUMNS + col] ?? null) : null),
        onHold: () => {
          if (!this.inResults) this.setFocusOnInput(false);
          this.openMenu();
        },
      },
    );
    this.element = h(
      "div",
      { class: "view view--search" },
      h("h1", { class: "page-title", text: t("search") }),
      this.input,
      this.status,
      this.results.element,
      this.info.element,
      this.menu.element,
    );
    this.input.addEventListener("input", () => this.scheduleSearch());
    this.input.addEventListener("focus", () => {
      this.results.forgetTap();
      if (this.inResults) this.setFocusOnInput(true);
    });
    this.results.element.addEventListener(
      "click",
      (event) => {
        const onCard = event.target instanceof Element && event.target.closest(".card");
        if (onCard && !this.inResults && this.items.length) this.setFocusOnInput(false);
      },
      true,
    );
    this.input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const query = this.input.value.trim();
      if (query && query === this.shownQuery) {
        this.enterResults();
        return;
      }
      void this.search().then(() => {
        if (query === this.shownQuery) this.enterResults();
      });
    });
  }

  onShow(): void {
    if (this.items.length && this.ctx.history.version !== this.historyVersion) {
      const position = this.results.position;
      this.show(this.items, this.status.hidden ? "" : (this.status.textContent ?? ""));
      if (position && this.inResults) this.results.focus(position.row, position.col);
    }
    if (!this.opened || !this.inResults) this.setFocusOnInput(true);
    this.opened = true;
  }

  destroy(): void {
    window.clearTimeout(this.timer);
  }

  private focusedItem(): Item | null {
    const position = this.results.position;
    return position ? (this.items[position.row * COLUMNS + position.col] ?? null) : null;
  }

  wantsHold(): boolean {
    return this.inResults && !this.menu.isOpen && this.focusedItem() !== null;
  }

  private openMenu(): boolean {
    const item = this.focusedItem();
    if (item) {
      const open = (fromStart: boolean) => this.ctx.openItem(item, [], fromStart);
      this.menu.open(item.title, itemActions(this.ctx, item, { open }));
    }
    return item !== null;
  }

  onAction(action: Action): boolean {
    if (this.menu.isOpen) return this.menu.onAction(action);
    if (action === "menu" && this.inResults) return this.openMenu();
    if (!this.inResults) {
      if (action === "back" && document.activeElement === this.input) {
        this.input.blur();
        return true;
      }
      if (action === "enter") {
        this.input.focus();
        return true;
      }
      if (action === "down" && this.items.length) {
        this.setFocusOnInput(false);
        return true;
      }
      return action !== "back" && document.activeElement === this.input;
    }
    if (action === "up" && this.results.position?.row === 0) {
      this.setFocusOnInput(true);
      return true;
    }
    return this.results.onAction(action);
  }

  async search(): Promise<void> {
    window.clearTimeout(this.timer);
    const query = this.input.value.trim();
    const generation = ++this.generation;
    if (!query) {
      this.shownQuery = "";
      this.show([], t("typeToSearch"));
      return;
    }
    if (this.items.length === 0) {
      this.status.textContent = t("searching");
      this.status.hidden = false;
    }
    try {
      const items = await this.ctx.api.search(query);
      if (generation !== this.generation) return;
      this.show(items, items.length ? "" : t("nothingFound", { query }));
      this.shownQuery = query;
    } catch (e) {
      if (generation !== this.generation) return;
      this.shownQuery = "";
      this.show([], t("searchFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  }

  private scheduleSearch(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.search(), this.debounceMs);
  }

  private show(items: Item[], message: string): void {
    this.items = items;
    this.historyVersion = this.ctx.history.version;
    const rows = [];
    for (let i = 0; i < items.length; i += COLUMNS) {
      rows.push({ cards: items.slice(i, i + COLUMNS).map((item) => ({ ...itemCard(item, this.ctx.image(item.image_url)), ...this.ctx.history.marks(item) })) });
    }
    this.results.setRows(rows);
    this.status.textContent = message;
    this.status.hidden = !message;
    if (!items.length) this.setFocusOnInput(true);
  }

  /** Moves from the field to the first result, if there are any. */
  private enterResults(): void {
    if (this.items.length === 0) return;
    this.results.focus(0, 0);
    this.setFocusOnInput(false);
  }

  private setFocusOnInput(onInput: boolean): void {
    this.inResults = !onInput;
    this.input.classList.toggle("is-focused", onInput);
    this.results.element.classList.toggle("is-inactive", onInput);
    if (onInput) this.input.focus();
    else this.input.blur();
    const at = this.results.position;
    this.info.show(!onInput && at ? (this.items[at.row * COLUMNS + at.col] ?? null) : null);
  }
}
