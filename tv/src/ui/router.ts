import type { Action } from "../input/keys";

export interface View {
  readonly element: HTMLElement;
  /** Returns true when the view used the action. Unused "back" closes the view. */
  onAction(action: Action): boolean;
  onShow?(): void;
  onHide?(): void;
  destroy?(): void;
}

/** A stack of full-screen views; only the top one is shown and gets keys. */
export class Router {
  private readonly stack: View[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly onExit: () => void,
  ) {}

  get top(): View | undefined {
    return this.stack[this.stack.length - 1];
  }

  get depth(): number {
    return this.stack.length;
  }

  push(view: View): void {
    const previous = this.top;
    if (previous) {
      previous.onHide?.();
      previous.element.hidden = true;
    }
    this.stack.push(view);
    this.root.append(view.element);
    view.onShow?.();
  }

  replace(view: View): void {
    const old = this.stack.pop();
    if (old) this.remove(old);
    this.push(view);
  }

  back(): void {
    if (this.stack.length <= 1) {
      this.onExit();
      return;
    }
    const old = this.stack.pop();
    if (old) this.remove(old);
    const top = this.top;
    if (top) {
      top.element.hidden = false;
      top.onShow?.();
    }
  }

  handle(action: Action): void {
    const top = this.top;
    if (!top) return;
    if (!top.onAction(action) && action === "back") this.back();
  }

  private remove(view: View): void {
    view.onHide?.();
    view.destroy?.();
    view.element.remove();
  }
}
