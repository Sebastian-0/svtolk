import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { type CardModel, plainText, renderCard, type SvtText } from "./card";
import { h } from "./dom";

export interface RowModel {
  title?: string;
  cards: CardModel[];
  /** A short row that always fits on screen, so it never slides sideways. */
  fixed?: boolean;
}

const RENDER_AHEAD = 12;
const INITIAL_CARDS = 16;

export interface RowsOptions {
  /**
   * Short rows that always fit: they never slide sideways, up and down keep the
   * column, and the page only scrolls if it is taller than the screen.
   */
  grid?: boolean;
  /** Puts SVT's headings and descriptions on screen, e.g. translated. */
  svtText?: SvtText;
  /** Told whenever focus lands on a card. */
  onFocus?: (row: number, col: number) => void;
}

interface RenderedRow {
  element: HTMLElement;
  track: HTMLElement;
  cards: HTMLElement[];
  model: RowModel;
}

/**
 * Horizontal rows of cards moved through with the remote, the layout of most
 * screens in the app. Long rows render their cards as focus approaches them.
 */
export class RowsBrowser {
  readonly element: HTMLElement;
  private readonly body: HTMLElement;
  private readonly content: HTMLElement;
  private readonly grid = new FocusGrid();
  private rows: RenderedRow[] = [];
  private scrollTop = 0;
  private wantedColumn = 0;

  constructor(
    private readonly onSelect: (row: number, col: number) => void,
    header: HTMLElement | null = null,
    private readonly options: RowsOptions = {},
  ) {
    this.content = h("div", { class: "rows__content" });
    this.body = h("div", { class: "rows__body" }, header, this.content);
    this.element = h("div", { class: "rows" }, this.body);
  }

  setRows(models: RowModel[]): void {
    this.content.replaceChildren();
    this.rows = models.map((model) => {
      const track = h("div", { class: "row__track" });
      let title: HTMLElement | null = null;
      if (model.title) {
        title = h("h2", { class: "row__title" });
        (this.options.svtText ?? plainText)(title, model.title);
      }
      const element = h("section", { class: "row" }, title, h("div", { class: "row__viewport" }, track));
      this.content.append(element);
      const row: RenderedRow = { element, track, cards: [], model };
      this.renderUpTo(row, INITIAL_CARDS);
      return row;
    });
    this.grid.setRows(models.map((m) => m.cards.length));
    this.paint();
  }

  get position(): { row: number; col: number } | null {
    return this.grid.position;
  }

  focus(row: number, col: number): void {
    this.grid.focus(row, col);
    this.wantedColumn = this.grid.position?.col ?? 0;
    this.paint();
  }

  onAction(action: Action): boolean {
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      const moved = this.grid.move(action);
      const position = this.grid.position;
      if (moved && position) {
        const vertical = action === "up" || action === "down";
        if (!vertical) this.wantedColumn = position.col;
        else if (this.options.grid) this.grid.focus(position.row, this.wantedColumn);
        this.paint();
      }
      return moved;
    }
    if (action === "enter") {
      const position = this.grid.position;
      if (position) this.onSelect(position.row, position.col);
      return position !== null;
    }
    return false;
  }

  private renderUpTo(row: RenderedRow, count: number): void {
    const target = Math.min(count, row.model.cards.length);
    for (let i = row.cards.length; i < target; i++) {
      const card = renderCard(row.model.cards[i], this.options.svtText);
      row.cards.push(card);
      row.track.append(card);
    }
  }

  private paint(): void {
    for (const row of this.rows) for (const card of row.cards) card.classList.remove("is-focused");
    const position = this.grid.position;
    if (!position) return;
    const row = this.rows[position.row];
    this.renderUpTo(row, position.col + RENDER_AHEAD);
    const card = row.cards[position.col];
    card.classList.add("is-focused");
    this.options.onFocus?.(position.row, position.col);
    if (this.options.grid) {
      this.body.style.transform = `translateY(${-this.scrollToShow(position.row)}px)`;
    } else {
      if (!row.model.fixed) {
        row.track.style.transform = `translateX(${-(card.offsetLeft - row.cards[0].offsetLeft)}px)`;
      }
      const top = row.element.offsetTop - (this.rows[0]?.element.offsetTop ?? 0);
      this.body.style.transform = `translateY(${-top}px)`;
    }
    for (const r of this.rows) r.element.classList.toggle("is-active", r === row);
  }

  /** Scrolls as little as possible to show the row, and not at all while the page fits. */
  private scrollToShow(index: number): number {
    if (index === 0) return (this.scrollTop = 0);
    const row = this.rows[index].element.getBoundingClientRect();
    const body = this.body.getBoundingClientRect();
    const top = row.top - body.top;
    const bottom = row.bottom - body.top + marginBelow(this.rows[index].element);
    const visible = this.element.clientHeight;
    if (bottom > this.scrollTop + visible) this.scrollTop = bottom - visible;
    if (top < this.scrollTop) this.scrollTop = top;
    // The last row's bottom margin isn't part of the body's measured height.
    const last = this.rows[this.rows.length - 1].element;
    const max = Math.max(0, body.height + marginBelow(last) - visible);
    this.scrollTop = Math.min(Math.max(this.scrollTop, 0), max);
    return Math.round(this.scrollTop);
  }
}

function marginBelow(element: HTMLElement): number {
  return parseFloat(getComputedStyle(element).marginBottom) || 0;
}
