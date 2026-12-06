import { h } from "../ui/dom";
import type { Router } from "../ui/router";

/** True on phones and tablets, where the app scrolls by swiping and is driven by taps. */
export function isTouch(): boolean {
  return document.documentElement.classList.contains("touch");
}

export function detectTouch(): boolean {
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  document.documentElement.classList.toggle("touch", coarse);
  // The page is laid out 1920 wide for the TV; a phone gets its own width instead.
  if (coarse) document.querySelector('meta[name="viewport"]')?.setAttribute("content", "width=device-width, initial-scale=1");
  return coarse;
}

/** The phone's back gesture goes back in the app; it uses up one spare history entry,
 * which is put back each time, except on the start page, where it leaves. */
export function bindBackGesture(router: Router, busy: () => boolean): void {
  if (!(window.history.state as { svtolk?: boolean } | null)?.svtolk) window.history.pushState({ svtolk: true }, "");
  window.addEventListener("popstate", () => {
    if (busy()) {
      window.history.pushState({ svtolk: true }, "");
      return;
    }
    if (router.depth <= 1) {
      window.history.back();
      return;
    }
    router.handle("back");
    window.history.pushState({ svtolk: true }, "");
  });
}

export function backButton(router: Router): HTMLElement {
  const button = h("button", { class: "touch-back", attrs: { type: "button", "aria-label": "Back" }, text: "‹" });
  button.addEventListener("click", () => router.handle("back"));
  return button;
}

export function indexOfTapped(items: readonly Element[], target: EventTarget | null): number {
  if (!(target instanceof Node)) return -1;
  return items.findIndex((item) => item.contains(target));
}
