import type { Language } from "../api/types";
import type { Action } from "../input/keys";
import { h } from "../ui/dom";
import { t } from "../i18n";
import { indexOfTapped } from "../input/touch";

/** Language code for SVT's own Swedish subtitles. */
export const ORIGINAL = "sv";
/** Menu choice that translates the current language again. */
export const RETRANSLATE = "retranslate";

export interface SubtitleChoice {
  /** null turns subtitles off. */
  code: string | null;
  label: string;
}

/** `current` is always offered, even if the language list hasn't loaded; `retranslate` adds Translate again. */
export function subtitleChoices(languages: Language[], current: string, retranslate = false): SubtitleChoice[] {
  const choices: SubtitleChoice[] = [
    { code: null, label: t("off") },
    { code: ORIGINAL, label: t("swedishOriginal") },
    ...languages.map((language) => ({ code: language.code, label: language.native_name })),
  ];
  if (!choices.some((choice) => choice.code === current)) choices.push({ code: current, label: current });
  if (retranslate && current !== ORIGINAL) choices.push({ code: RETRANSLATE, label: t("translateAgain") });
  return choices;
}

/** The in-player list for picking subtitles; Up/Down to move, OK to pick, Back to close. */
export class SubtitleMenu {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  private choices: SubtitleChoice[] = [];
  private focused = 0;
  private current: string | null = null;

  constructor(private readonly onPick: (code: string | null) => void) {
    this.list = h("div", { class: "menu__list" });
    this.element = h("div", { class: "player__menu" }, h("div", { class: "menu__title", text: t("hintSubtitles") }), this.list);
    this.element.hidden = true;
    this.list.addEventListener("click", (event) => {
      const index = indexOfTapped([...this.list.children], event.target);
      if (index < 0) return;
      this.focused = index;
      this.onAction("enter");
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(choices: SubtitleChoice[], current: string | null): void {
    this.choices = choices;
    this.current = current;
    this.focused = Math.max(0, choices.findIndex((choice) => choice.code === current));
    this.element.hidden = false;
    this.paint();
  }

  close(): void {
    this.element.hidden = true;
  }

  /** Takes every key but Stop while open, so the player underneath doesn't seek or pause. */
  onAction(action: Action): boolean {
    if (!this.isOpen) return false;
    if (action === "up") this.focused = Math.max(0, this.focused - 1);
    else if (action === "down") this.focused = Math.min(this.choices.length - 1, this.focused + 1);
    else if (action === "back") this.close();
    else if (action === "stop") {
      this.close();
      return false;
    }
    else if (action === "enter") {
      const choice = this.choices[this.focused];
      this.close();
      if (choice) this.onPick(choice.code);
      return true;
    }
    this.paint();
    return true;
  }

  private paint(): void {
    this.list.replaceChildren(
      ...this.choices.map((choice, i) => {
        const classes = ["menu__item"];
        if (i === this.focused) classes.push("is-focused");
        if (choice.code === this.current) classes.push("is-selected");
        return h("div", { class: classes.join(" "), text: choice.label });
      }),
    );
  }
}
