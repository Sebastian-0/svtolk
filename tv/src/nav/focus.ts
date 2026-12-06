export type Direction = "up" | "down" | "left" | "right";

export interface Position {
  row: number;
  col: number;
}

/** Remote-control focus over rows of different lengths. Each row remembers its column. */
export class FocusGrid {
  private rowLengths: number[] = [];
  private columns: number[] = [];
  private current = 0;

  constructor(rowLengths: number[] = []) {
    this.setRows(rowLengths);
  }

  setRows(rowLengths: number[]): void {
    this.rowLengths = [...rowLengths];
    this.columns = rowLengths.map((length, i) => Math.min(this.columns[i] ?? 0, Math.max(length - 1, 0)));
    if (this.rowLengths[this.current] === undefined || this.rowLengths[this.current] === 0) {
      this.current = this.nearestRow(this.current, 1) ?? this.nearestRow(this.current, -1) ?? 0;
    }
  }

  get position(): Position | null {
    if (!this.rowLengths[this.current]) return null;
    return { row: this.current, col: this.columns[this.current] };
  }

  focus(row: number, col: number): void {
    if (!this.rowLengths[row]) return;
    this.current = row;
    this.columns[row] = Math.max(0, Math.min(col, this.rowLengths[row] - 1));
  }

  /** Returns whether focus moved; false means the edge was reached. */
  move(direction: Direction): boolean {
    if (!this.rowLengths[this.current]) return false;
    if (direction === "left" || direction === "right") {
      const delta = direction === "left" ? -1 : 1;
      const col = this.columns[this.current] + delta;
      if (col < 0 || col >= this.rowLengths[this.current]) return false;
      this.columns[this.current] = col;
      return true;
    }
    const next = this.nearestRow(this.current + (direction === "up" ? -1 : 1), direction === "up" ? -1 : 1);
    if (next === null) return false;
    this.current = next;
    return true;
  }

  private nearestRow(start: number, step: number): number | null {
    for (let row = start; row >= 0 && row < this.rowLengths.length; row += step) {
      if (this.rowLengths[row] > 0) return row;
    }
    return null;
  }
}
