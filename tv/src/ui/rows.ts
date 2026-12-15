import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { type CardModel, plainText, renderCard, type SvtText } from "./card";
import { h } from "./dom";
import { indexOfTapped, isTouch } from "../input/touch";

export interface RowModel {
  title?: string;
  /** The title is the app's own text, already in the menu language, rather than SVT's. */
  ownTitle?: boolean;
  cards: CardModel[];
  /** A short row that always fits on screen, so it never slides sideways. */
  fixed?: boolean;
}

const RENDER_AHEAD = 12;
const LONG_PRESS_MS = 500;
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
  /** How much of the bottom of the rows something else covers, such as the info panel. */
  coveredBelow?: () => number;
  /** Cards with nothing to show before opening (menu buttons, categories) open on the first tap. */
  opensOnFirstTap?: (row: number, col: number) => boolean;
  /**
   * The header is a focus stop above the first row, and focused first, so the page
   * opens at its top. Down or OK moves to the rows; up from the first row comes back.
   */
  headerStop?: boolean;
  /** Told whenever focus lands on the header. */
  onHeaderFocus?: () => void;
  /** A long press on a card, on touch screens; holding OK is sent as the "menu" action instead. */
  onHold?: (row: number, col: number) => void;
  /** OK on the header; returns true when it was used, otherwise OK moves to the rows. */
  onHeaderEnter?: () => boolean;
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
  /** The card focused by the last tap; tapping it again opens it. */
  private tapped: { row: number; col: number } | null = null;
  private onHeader: boolean;
  private pressTimer: number | undefined;
  /** A long press just opened the menu, so the click that ends it must not open the card. */
  private longPressed = false;

  constructor(
    private readonly onSelect: (row: number, col: number) => void,
    private readonly header: HTMLElement | null = null,
    private readonly options: RowsOptions = {},
  ) {
    this.onHeader = this.headerStops;
    this.content = h("div", { class: "rows__content" });
    this.body = h("div", { class: "rows__body" }, header, this.content);
    this.element = h("div", { class: "rows" }, this.body);
    this.content.addEventListener("click", (event) => {
      if (this.longPressed) this.longPressed = false;
      else this.tap(event.target);
    });
    this.content.addEventListener("pointerdown", () => (this.longPressed = false));
    // iOS sends no contextmenu for a long press, so it is timed from the touch.
    this.content.addEventListener("touchstart", (event) => {
      window.clearTimeout(this.pressTimer);
      this.pressTimer = window.setTimeout(() => this.longPress(event.target), LONG_PRESS_MS);
    }, { passive: true });
    for (const type of ["touchmove", "touchend", "touchcancel"]) {
      this.content.addEventListener(type, () => window.clearTimeout(this.pressTimer), { passive: true });
    }
    this.content.addEventListener("contextmenu", (event) => {
      if (this.cardAt(event.target) === null || !this.options.onHold) return;
      event.preventDefault();
      if (!this.longPressed) this.longPress(event.target);
    });
  }

  private cardAt(target: EventTarget | null): { row: number; col: number } | null {
    const row = indexOfTapped(this.rows.map((r) => r.element), target);
    const col = row < 0 ? -1 : indexOfTapped(this.rows[row].cards, target);
    return col < 0 ? null : { row, col };
  }

  private longPress(target: EventTarget | null): void {
    const card = this.cardAt(target);
    if (!card || !this.options.onHold) return;
    this.longPressed = true;
    this.focus(card.row, card.col);
    this.options.onHold(card.row, card.col);
  }

  private tap(target: EventTarget | null): void {
    const row = indexOfTapped(this.rows.map((r) => r.element), target);
    const col = row < 0 ? -1 : indexOfTapped(this.rows[row].cards, target);
    if (col < 0) return;
    const again = this.tapped?.row === row && this.tapped.col === col;
    if (again || this.options.opensOnFirstTap?.(row, col)) {
      this.onSelect(row, col);
      return;
    }
    this.focus(row, col);
    this.tapped = { row, col };
  }

  /**
   * Shows `models`, keeping what is already drawn where it is unchanged: a row
   * with the same title and as many cards is reused, with only the cards that
   * differ drawn again.
   */
  setRows(models: RowModel[]): void {
    this.tapped = null;
    const drawn = new Map(rowKeys(this.rows.map((row) => row.model)).map((key, i) => [key, this.rows[i]]));
    const keys = rowKeys(models);
    this.rows = models.map((model, i) => {
      const old = drawn.get(keys[i]);
      return old && sameShape(old.model, model) ? this.redraw(old, model) : this.draw(model);
    });
    const kept = new Set(this.rows.map((row) => row.element));
    for (const child of [...this.content.children]) if (!kept.has(child as HTMLElement)) child.remove();
    // Moving rows that stay in place would make the TV lay out the whole page again.
    for (const [i, row] of this.rows.entries()) {
      const here = this.content.children[i] ?? null;
      if (here !== row.element) this.content.insertBefore(row.element, here);
    }
    this.grid.setRows(models.map((m) => m.cards.length));
    this.paint();
  }

  private draw(model: RowModel): RenderedRow {
    const track = h("div", { class: "row__track" });
    let title: HTMLElement | null = null;
    if (model.title) {
      title = h("h2", { class: "row__title" });
      (model.ownTitle ? plainText : (this.options.svtText ?? plainText))(title, model.title);
    }
    const viewport = h("div", { class: "row__viewport" }, track);
    const element = h("section", { class: model.fixed ? "row row--fixed" : "row" }, title, viewport);
    const row: RenderedRow = { element, track, cards: [], model };
    viewport.addEventListener("scroll", () => {
      if (viewport.scrollLeft + 2 * viewport.clientWidth > viewport.scrollWidth) {
        this.renderUpTo(row, row.cards.length + RENDER_AHEAD);
      }
    });
    this.renderUpTo(row, INITIAL_CARDS);
    return row;
  }

  /** Draws again only the cards of `row` that differ in `model`. */
  private redraw(row: RenderedRow, model: RowModel): RenderedRow {
    for (const [i, card] of row.cards.entries()) {
      if (sameCard(row.model.cards[i], model.cards[i])) continue;
      const fresh = renderCard(model.cards[i], this.options.svtText);
      card.replaceWith(fresh);
      row.cards[i] = fresh;
    }
    row.model = model;
    return row;
  }

  /** Touch screens scroll natively and are tapped, so the header is never a stop there. */
  private get headerStops(): boolean {
    return Boolean(this.options.headerStop && this.header && !isTouch());
  }

  /** The next tap on a card only focuses it, even if it was the last one tapped. */
  forgetTap(): void {
    this.tapped = null;
  }

  /** Scrolls again to the focused card, e.g. after what covers the rows changed size. */
  relayout(): void {
    const position = this.grid.position;
    if (!position || this.onHeader || isTouch()) return;
    const row = this.rows[position.row];
    this.slideTo(row, row.cards[position.col], position.row);
  }

  /** The focused card, or null while nothing or the header is focused. */
  get position(): { row: number; col: number } | null {
    return this.onHeader ? null : this.grid.position;
  }

  /** The card the rows are entered at from the header, while the header is focused. */
  enterAt(row: number, col: number): void {
    if (this.onHeader) this.grid.focus(row, col);
  }

  focus(row: number, col: number): void {
    this.tapped = null;
    this.onHeader = false;
    this.grid.focus(row, col);
    this.wantedColumn = this.grid.position?.col ?? 0;
    this.paint();
  }

  onAction(action: Action): boolean {
    if (this.onHeader) {
      if (action === "enter" && this.options.onHeaderEnter?.()) return true;
      if ((action !== "down" && action !== "enter") || !this.grid.position) return false;
      this.onHeader = false;
      this.paint();
      return true;
    }
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      this.tapped = null;
      const moved = this.grid.move(action);
      if (!moved && action === "up" && this.headerStops) {
        this.onHeader = true;
        this.paint();
        return true;
      }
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
    const wasOnHeader = this.header?.classList.contains("is-focused") ?? false;
    this.header?.classList.toggle("is-focused", this.onHeader);
    if (this.onHeader) {
      for (const r of this.rows) r.element.classList.remove("is-active");
      this.scrollTop = 0;
      this.body.style.transform = "translateY(0px)";
      if (!wasOnHeader) this.options.onHeaderFocus?.();
      return;
    }
    const position = this.grid.position;
    if (!position) return;
    const row = this.rows[position.row];
    this.renderUpTo(row, position.col + RENDER_AHEAD);
    const card = row.cards[position.col];
    card.classList.add("is-focused");
    this.options.onFocus?.(position.row, position.col);
    // On touch screens the page scrolls natively by swiping instead.
    if (!isTouch()) this.slideTo(row, card, position.row);
    for (const r of this.rows) r.element.classList.toggle("is-active", r === row);
  }

  private slideTo(row: RenderedRow, card: HTMLElement, index: number): void {
    if (this.options.grid) {
      this.body.style.transform = `translateY(${-this.scrollToShow(index)}px)`;
      return;
    }
    if (!row.model.fixed) {
      row.track.style.transform = `translateX(${-(card.offsetLeft - row.cards[0].offsetLeft)}px)`;
    }
    let top = row.element.offsetTop - (this.rows[0]?.element.offsetTop ?? 0);
    const covered = this.options.coveredBelow?.() ?? 0;
    if (covered > 0) {
      const rowBottom = row.element.getBoundingClientRect().bottom - this.body.getBoundingClientRect().top;
      top = Math.max(top, Math.round(rowBottom - (this.element.clientHeight - covered)));
    }
    this.body.style.transform = `translateY(${-top}px)`;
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

/** A row's title, counted when several share one, or its place when it has none. */
function rowKeys(models: RowModel[]): string[] {
  const seen = new Map<string, number>();
  return models.map((model, i) => {
    if (!model.title) return `#${i}`;
    const count = (seen.get(model.title) ?? 0) + 1;
    seen.set(model.title, count);
    return `${model.title}#${count}`;
  });
}

function sameShape(a: RowModel, b: RowModel): boolean {
  return a.cards.length === b.cards.length && a.fixed === b.fixed && a.ownTitle === b.ownTitle;
}

function sameCard(a: CardModel, b: CardModel): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
