import type { SubtitleStatus } from "../api/types";
import { h } from "../ui/dom";
import { t } from "../i18n";

const BLOCKS = 10;

export class TranslationProgress {
  readonly element: HTMLElement;
  private readonly label: HTMLElement;
  private readonly blocks: HTMLElement[];
  private readonly percent: HTMLElement;

  constructor() {
    this.label = h("span", { class: "progress__label" });
    this.blocks = Array.from({ length: BLOCKS }, () => h("i"));
    this.percent = h("span", { class: "progress__percent" });
    this.element = h(
      "div",
      { class: "player__progress", attrs: { role: "status" } },
      this.label,
      h("span", { class: "progress__bar" }, ...this.blocks),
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
    this.label.textContent = t(waiting ? "preparing" : "translatingTo", { language: languageName });
    const filled = Math.floor(fraction * BLOCKS);
    this.blocks.forEach((block, i) => block.classList.toggle("is-on", i < filled));
    this.percent.textContent = waiting ? "" : `${Math.floor(100 * fraction)}%`;
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
