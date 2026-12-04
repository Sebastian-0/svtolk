import type { AppContext } from "../app";
import { ApiClient } from "../api/client";
import type { Language } from "../api/types";
import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { normalizeServerUrl } from "../settings";
import { h } from "../ui/dom";
import { ORIGINAL } from "../player/subtitleMenu";

const ORIGINAL_LANGUAGE: Language = { code: ORIGINAL, name: "Swedish", native_name: "Svenska (original)" };
import type { View } from "../ui/router";

/**
 * The Pi's address and the subtitle language. Shown first when the address is
 * unknown; saving checks that the server answers before closing.
 */
export class SettingsView implements View {
  readonly element: HTMLElement;
  readonly serverInput: HTMLInputElement;
  private readonly languageList: HTMLElement;
  private readonly message: HTMLElement;
  private readonly saveButton: HTMLElement;
  private languages: Language[] = [];
  private language: string;
  private readonly grid = new FocusGrid([1, 0, 1]);

  constructor(
    private readonly ctx: AppContext,
    private readonly onSaved: (client: ApiClient) => void,
    private readonly makeClient: (url: string) => ApiClient = (url) => new ApiClient(url),
  ) {
    const settings = ctx.settings();
    this.language = settings.language;
    this.serverInput = h("input", {
      class: "settings__input",
      attrs: { type: "url", placeholder: "Raspberry Pi address, e.g. 192.168.1.20" },
    });
    this.serverInput.value = settings.serverUrl;
    this.serverInput.addEventListener("change", () => void this.loadLanguages());
    this.languageList = h("div", { class: "settings__languages" });
    this.message = h("p", { class: "status" });
    this.saveButton = h("div", { class: "button", text: "Save" });
    this.element = h(
      "div",
      { class: "view view--settings" },
      h("h1", { class: "page-title", text: "Settings" }),
      h("label", { class: "settings__label", text: "Server" }),
      this.serverInput,
      h("label", { class: "settings__label", text: "Subtitle language" }),
      this.languageList,
      this.saveButton,
      this.message,
    );
  }

  onShow(): void {
    void this.loadLanguages();
    this.paint();
  }

  private async loadLanguages(): Promise<void> {
    const url = normalizeSafe(this.serverInput.value);
    if (!url) {
      this.message.textContent = "Enter the address of the Raspberry Pi, then choose Save.";
      return;
    }
    try {
      const config = await this.makeClient(url).config();
      this.languages = [ORIGINAL_LANGUAGE, ...config.languages];
      if (!this.languages.some((l) => l.code === this.language)) this.language = config.default_language;
      this.message.textContent = "";
    } catch (e) {
      this.message.textContent = `Cannot reach ${url}: ${e instanceof Error ? e.message : String(e)}`;
    }
    this.grid.setRows([1, this.languages.length, 1]);
    this.paint();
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
    if (position.row === 0) this.serverInput.focus();
    if (position.row === 1) {
      this.language = this.languages[position.col].code;
      this.paint();
    }
    if (position.row === 2) void this.save();
    return true;
  }

  async save(): Promise<void> {
    const url = normalizeSafe(this.serverInput.value);
    if (!url) {
      this.message.textContent = "That address doesn't look right.";
      return;
    }
    this.message.textContent = "Checking…";
    const client = this.makeClient(url);
    try {
      await client.config();
    } catch (e) {
      this.message.textContent = `Cannot reach ${url}: ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    this.serverInput.value = url;
    this.ctx.saveSettings({ ...this.ctx.settings(), serverUrl: url, language: this.language });
    this.onSaved(client);
  }

  private paint(): void {
    const position = this.grid.position;
    this.serverInput.classList.toggle("is-focused", position?.row === 0);
    this.saveButton.classList.toggle("is-focused", position?.row === 2);
    this.languageList.replaceChildren(
      ...this.languages.map((language, i) => {
        const classes = ["chip"];
        if (language.code === this.language) classes.push("is-selected");
        if (position?.row === 1 && position.col === i) classes.push("is-focused");
        return h("div", { class: classes.join(" "), text: language.native_name });
      }),
    );
  }
}

function normalizeSafe(value: string): string {
  try {
    return normalizeServerUrl(value);
  } catch {
    return "";
  }
}
