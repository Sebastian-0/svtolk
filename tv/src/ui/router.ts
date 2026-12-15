import type { Action } from "../input/keys";
import type { Page } from "../looks/look";

export interface View {
  readonly element: HTMLElement;
  /** Which screen this is, for looks that label screens. */
  readonly page?: Page;
  /** Returns true when the view used the action. Unused "back" closes the view. */
  onAction(action: Action): boolean;
  onShow?(): void;
  /** Redraws what shows the watch history, e.g. after the Pi's copy arrived. */
  refresh?(): void;
  /** Whether holding OK would open a menu here, so a press must wait for the key to be let go. */
  wantsHold?(): boolean;
  onHide?(): void;
  destroy?(): void;
}

/** A stack of full-screen views; only the top one is shown and gets keys. */
export class Router {
  private readonly stack: View[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly onExit: () => void,
    private readonly decorate: (view: View) => void = () => undefined,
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
    if (!view.element.isConnected) this.decorate(view);
    this.root.append(view.element);
    view.onShow?.();
  }

  replace(view: View): void {
    const old = this.stack.pop();
    if (old) this.remove(old);
    this.push(view);
  }

  reset(view: View): void {
    const top = this.stack.pop();
    if (top) this.remove(top);
    for (let old = this.stack.pop(); old; old = this.stack.pop()) {
      old.destroy?.();
      old.element.remove();
    }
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
