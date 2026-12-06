import type { AppContext } from "../app";
import { ApiClient } from "../api/client";
import type { Language } from "../api/types";
import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { normalizeServerUrl } from "../settings";
import { LOCALES, type Locale, menuLocale, t } from "../i18n";
import { h } from "../ui/dom";
import { ORIGINAL } from "../player/subtitleMenu";
import { LOOKS, lookById, thumbnailsFor, type Look, type ThumbnailMode } from "../looks";
import type { View } from "../ui/router";

const enum Row {
  Server,
  Language,
  Menu,
  Look,
  Thumbnails,
  Save,
}

/**
 * The Pi's address, the subtitle and menu languages, and the look. Shown first when the address is
 * unknown; saving checks that the server answers before closing.
 */
export class SettingsView implements View {
  readonly element: HTMLElement;
  readonly serverInput: HTMLInputElement;
  private readonly languageList: HTMLElement;
  private readonly message: HTMLElement;
  private readonly saveButton: HTMLElement;
  private readonly lookList: HTMLElement;
  private readonly thumbnailList: HTMLElement;
  private readonly thumbnailLabel: HTMLElement;
  private readonly menuList: HTMLElement;
  private languages: Language[] = [];
  private language: string;
  private menuLanguage: Locale;
  private look: Look;
  private thumbnails: ThumbnailMode;
  private readonly grid = new FocusGrid();

  constructor(
    private readonly ctx: AppContext,
    private readonly onSaved: (client: ApiClient) => void,
    private readonly makeClient: (url: string) => ApiClient = (url) => new ApiClient(url),
  ) {
    const settings = ctx.settings();
    this.language = settings.language;
    this.menuLanguage = menuLocale(settings.menuLanguage);
    this.look = lookById(settings.look);
    this.thumbnails = thumbnailsFor(this.look, settings);
    this.serverInput = h("input", {
      class: "settings__input",
      attrs: { type: "url", placeholder: t("serverPlaceholder") },
    });
    this.serverInput.value = settings.serverUrl;
    this.serverInput.addEventListener("change", () => void this.loadLanguages());
    this.serverInput.addEventListener("focus", () => {
      this.grid.focus(Row.Server, 0);
      this.paint();
    });
    this.languageList = h("div", { class: "settings__languages" });
    this.menuList = h("div", { class: "settings__languages" });
    this.lookList = h("div", { class: "settings__languages" });
    this.thumbnailList = h("div", { class: "settings__languages" });
    this.thumbnailLabel = h("label", { class: "settings__label", text: t("thumbnails") });
    this.message = h("p", { class: "status" });
    this.saveButton = h("div", { class: "button", text: t("save"), attrs: { "data-row": String(Row.Save), "data-col": "0" } });
    this.element = h(
      "div",
      { class: "view view--settings" },
      h("h1", { class: "page-title", text: t("settings") }),
      h("label", { class: "settings__label", text: t("server") }),
      this.serverInput,
      h("label", { class: "settings__label", text: t("subtitleLanguage") }),
      this.languageList,
      h("label", { class: "settings__label", text: t("menuLanguage") }),
      this.menuList,
      h("label", { class: "settings__label", text: t("look") }),
      this.lookList,
      this.thumbnailLabel,
      this.thumbnailList,
      this.saveButton,
      this.message,
    );
    this.element.addEventListener("click", (event) => this.tap(event.target));
  }

  private tap(target: EventTarget | null): void {
    const tapped = target instanceof Element ? target.closest<HTMLElement>("[data-row]") : null;
    if (!tapped) return;
    this.grid.focus(Number(tapped.dataset.row), Number(tapped.dataset.col));
    this.onAction("enter");
  }

  readonly page = { kind: "settings", title: t("settings") } as const;

  onShow(): void {
    this.updateRows();
    void this.loadLanguages();
  }

  private updateRows(): void {
    this.grid.setRows([1, this.languages.length, LOCALES.length, LOOKS.length, this.look.thumbnailModes.length, 1]);
    this.paint();
  }

  private async loadLanguages(): Promise<void> {
    const url = normalizeSafe(this.serverInput.value);
    if (!url) {
      this.message.textContent = t("enterAddress");
      return;
    }
    try {
      const config = await this.makeClient(url).config();
      this.languages = [{ code: ORIGINAL, name: t("swedish"), native_name: t("swedishOriginal") }, ...config.languages];
      if (!this.languages.some((l) => l.code === this.language)) this.language = config.default_language;
      this.message.textContent = "";
    } catch (e) {
      this.message.textContent = t("cannotReach", { url, error: e instanceof Error ? e.message : String(e) });
    }
    this.updateRows();
  }

  onAction(action: Action): boolean {
    if (action === "back" && document.activeElement === this.serverInput) {
      this.serverInput.blur();
      return true;
    }
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      if (document.activeElement === this.serverInput) this.serverInput.blur();
      const moved = this.grid.move(action);
      this.paint();
      return moved;
    }
    if (action !== "enter") return false;
    const position = this.grid.position;
    if (!position) return false;
    if (position.row === Row.Server) this.serverInput.focus();
    if (position.row === Row.Language) {
      this.language = this.languages[position.col].code;
      this.paint();
    }
    if (position.row === Row.Menu) {
      this.menuLanguage = LOCALES[position.col].value;
      this.paint();
    }
    if (position.row === Row.Look) {
      if (this.look !== LOOKS[position.col]) this.thumbnails = LOOKS[position.col].defaultThumbnails;
      this.look = LOOKS[position.col];
      this.updateRows();
    }
    if (position.row === Row.Thumbnails) {
      this.thumbnails = this.look.thumbnailModes[position.col].value;
      this.paint();
    }
    if (position.row === Row.Save) void this.save();
    return true;
  }

  async save(): Promise<void> {
    const url = normalizeSafe(this.serverInput.value);
    if (!url) {
      this.message.textContent = t("badAddress");
      return;
    }
    this.message.textContent = t("checking");
    const client = this.makeClient(url);
    try {
      await client.config();
    } catch (e) {
      this.message.textContent = t("cannotReach", { url, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    this.serverInput.value = url;
    this.ctx.saveSettings({
      ...this.ctx.settings(),
      serverUrl: url,
      language: this.language,
      menuLanguage: this.menuLanguage,
      look: this.look.id,
      thumbnails: this.thumbnails,
    });
    this.onSaved(client);
  }

  private paint(): void {
    const position = this.grid.position;
    this.serverInput.classList.toggle("is-focused", position?.row === Row.Server);
    this.saveButton.classList.toggle("is-focused", position?.row === Row.Save);
    const chips = (row: number, items: { label: string; selected: boolean }[]) =>
      items.map(({ label, selected }, i) => {
        const classes = ["chip"];
        if (selected) classes.push("is-selected");
        if (position?.row === row && position.col === i) classes.push("is-focused");
        return h("div", { class: classes.join(" "), text: label, attrs: { "data-row": String(row), "data-col": String(i) } });
      });
    this.languageList.replaceChildren(
      ...chips(Row.Language, this.languages.map((l) => ({ label: l.native_name, selected: l.code === this.language }))),
    );
    this.menuList.replaceChildren(
      ...chips(Row.Menu, LOCALES.map((l) => ({ label: l.label, selected: l.value === this.menuLanguage }))),
    );
    this.lookList.replaceChildren(
      ...chips(Row.Look, LOOKS.map((look) => ({ label: t(look.name), selected: look === this.look }))),
    );
    const modes = this.look.thumbnailModes;
    this.thumbnailLabel.hidden = modes.length === 0;
    this.thumbnailList.replaceChildren(
      ...chips(Row.Thumbnails, modes.map((mode) => ({ label: t(mode.label), selected: mode.value === this.thumbnails }))),
    );
    const focused = this.element.querySelector<HTMLElement>(".is-focused");
    focused?.scrollIntoView?.({ block: "nearest" });
  }
}

function normalizeSafe(value: string): string {
  try {
    return normalizeServerUrl(value);
  } catch {
    return "";
  }
}
