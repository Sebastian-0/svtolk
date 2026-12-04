import type { SubtitleStatus } from "../api/types";
import { h } from "../ui/dom";

export class TranslationProgress {
  readonly element: HTMLElement;
  private readonly label: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly percent: HTMLElement;

  constructor() {
    this.label = h("span", { class: "progress__label" });
    this.fill = h("i");
    this.percent = h("span", { class: "progress__percent" });
    this.element = h(
      "div",
      { class: "player__progress", attrs: { role: "status" } },
      this.label,
      h("span", { class: "progress__bar" }, this.fill),
      this.percent,
    );
    this.element.hidden = true;
  }

  update(status: SubtitleStatus | null, languageName: string): void {
    const waiting = status === null;
    if (!waiting && status.state !== "translating") {
      this.element.hidden = true;
      return;
    }
    const fraction = waiting || !status.total ? 0 : status.translated / status.total;
    this.label.textContent = waiting ? `Preparing ${languageName}` : `Translating to ${languageName}`;
    this.fill.style.width = `${Math.round(100 * fraction)}%`;
    this.percent.textContent = waiting ? "" : `${Math.floor(100 * fraction)}%`;
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
