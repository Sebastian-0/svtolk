import type { Action } from "../input/keys";
import { indexOfTapped } from "../input/touch";
import { h } from "./dom";

export type MenuIcon = "play" | "fromStart" | "seen" | "unseen" | "allSeen" | "add" | "remove" | "show" | "dismiss";

/** Lines on a 12×12 grid, drawn rather than typed so they look the same whatever font the TV has. */
const ICONS: Record<MenuIcon, string> = {
  play: "M3.5 1.5 L10 6 L3.5 10.5 Z",
  fromStart: "M2.5 2 V10 M10 2 L4.5 6 L10 10 Z",
  seen: "M2 6.5 L5 9.5 L10.5 3",
  unseen: "M11 6 A5 5 0 1 1 1 6 A5 5 0 1 1 11 6",
  allSeen: "M0.5 6.5 L3 9 L7.5 3.5 M5 8.5 L5.5 9 L11.5 3",
  add: "M6 1.5 V10.5 M1.5 6 H10.5",
  remove: "M1.5 6 H10.5",
  show: "M1.5 6 H10 M6.5 2.5 L10 6 L6.5 9.5",
  dismiss: "M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5",
};

export function menuIcon(kind: MenuIcon): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("class", "menu__icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[kind]);
  svg.append(path);
  return svg;
}

export interface MenuChoice {
  label: string;
  icon: MenuIcon;
  run(): void | Promise<void>;
}

/** What can be done with one item, over the screen; Up/Down to move, OK to pick, Back to close. */
export class ActionMenu {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly list: HTMLElement;
  private groups: MenuChoice[][] = [];
  private choices: MenuChoice[] = [];
  private focused = 0;

  /** `done` is told after a choice has run, e.g. to redraw what it changed. */
  constructor(private readonly done: () => void = () => undefined) {
    this.title = h("div", { class: "menu__title" });
    this.list = h("div", { class: "menu__list" });
    const panel = h("div", { class: "action-menu__panel" }, this.title, this.list);
    this.element = h("div", { class: "action-menu" }, panel);
    this.element.hidden = true;
    this.list.addEventListener("click", (event) => {
      event.stopPropagation();
      const index = indexOfTapped([...this.list.querySelectorAll(".menu__item")], event.target);
      if (index < 0) return;
      this.focused = index;
      this.onAction("enter");
    });
    this.element.addEventListener("click", (event) => {
      if (event.target === this.element) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Each group of choices is set apart from the next by a line. */
  open(title: string, groups: MenuChoice[][]): void {
    this.groups = groups.filter((group) => group.length);
    this.choices = this.groups.flat();
    if (!this.choices.length) return;
    this.focused = 0;
    this.title.textContent = title;
    this.element.hidden = false;
    this.paint();
  }

  close(): void {
    this.element.hidden = true;
  }

  /** Takes every key while open, so the screen underneath doesn't move. */
  onAction(action: Action): boolean {
    if (!this.isOpen) return false;
    if (action === "up") this.focused = Math.max(0, this.focused - 1);
    else if (action === "down") this.focused = Math.min(this.choices.length - 1, this.focused + 1);
    else if (action === "back" || action === "menu") this.close();
    else if (action === "enter") {
      const choice = this.choices[this.focused];
      this.close();
      if (choice) void Promise.resolve(choice.run()).then(this.done, this.done);
      return true;
    }
    this.paint();
    return true;
  }

  private paint(): void {
    const rows: HTMLElement[] = [];
    let i = 0;
    for (const [g, group] of this.groups.entries()) {
      if (g > 0) rows.push(h("div", { class: "menu__divider" }));
      for (const choice of group) {
        rows.push(
          h(
            "div",
            { class: i === this.focused ? "menu__item is-focused" : "menu__item" },
            menuIcon(choice.icon),
            h("span", { text: choice.label }),
          ),
        );
        i += 1;
      }
    }
    this.list.replaceChildren(...rows);
  }
}
