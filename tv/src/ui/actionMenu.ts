import type { Action } from "../input/keys";
import { indexOfTapped } from "../input/touch";
import { h } from "./dom";

export interface MenuChoice {
  label: string;
  run(): void | Promise<void>;
}

/** What can be done with one item, over the screen; Up/Down to move, OK to pick, Back to close. */
export class ActionMenu {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly list: HTMLElement;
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
      const index = indexOfTapped([...this.list.children], event.target);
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

  open(title: string, choices: MenuChoice[]): void {
    if (!choices.length) return;
    this.choices = choices;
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
    this.list.replaceChildren(
      ...this.choices.map((choice, i) =>
        h("div", { class: i === this.focused ? "menu__item is-focused" : "menu__item", text: choice.label }),
      ),
    );
  }
}
