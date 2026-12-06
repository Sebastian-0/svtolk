import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { type CardModel, renderCard } from "./card";
import { h } from "./dom";

export interface RowModel {
  title?: string;
  cards: CardModel[];
}

const RENDER_AHEAD = 12;
const INITIAL_CARDS = 16;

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

  constructor(
    private readonly onSelect: (row: number, col: number) => void,
    header: HTMLElement | null = null,
  ) {
    this.content = h("div", { class: "rows__content" });
    this.body = h("div", { class: "rows__body" }, header, this.content);
    this.element = h("div", { class: "rows" }, this.body);
  }

  setRows(models: RowModel[]): void {
    this.content.replaceChildren();
    this.rows = models.map((model) => {
      const track = h("div", { class: "row__track" });
      const element = h(
        "section",
        { class: "row" },
        model.title ? h("h2", { class: "row__title", text: model.title }) : null,
        h("div", { class: "row__viewport" }, track),
      );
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
    this.paint();
  }

  onAction(action: Action): boolean {
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      const moved = this.grid.move(action);
      if (moved) this.paint();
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
      const card = renderCard(row.model.cards[i]);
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
    row.track.style.transform = `translateX(${-(card.offsetLeft - row.cards[0].offsetLeft)}px)`;
    const top = row.element.offsetTop - (this.rows[0]?.element.offsetTop ?? 0);
    this.body.style.transform = `translateY(${-top}px)`;
    for (const r of this.rows) r.element.classList.toggle("is-active", r === row);
  }
}
