import type { AppContext } from "../app";
import { ApiClient } from "../api/client";
import type { Language } from "../api/types";
import type { Action } from "../input/keys";
import { FocusGrid } from "../nav/focus";
import { normalizeServerUrl } from "../settings";
import { h } from "../ui/dom";
import { ORIGINAL } from "../player/subtitleMenu";
import { LOOKS, lookById, type Look, type ThumbnailMode } from "../looks";
import type { View } from "../ui/router";

const ORIGINAL_LANGUAGE: Language = { code: ORIGINAL, name: "Swedish", native_name: "Svenska (original)" };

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
  private readonly lookList: HTMLElement;
  private readonly thumbnailList: HTMLElement;
  private readonly thumbnailLabel: HTMLElement;
  private languages: Language[] = [];
  private language: string;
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
    this.look = lookById(settings.look);
    this.thumbnails = settings.thumbnails;
    this.serverInput = h("input", {
      class: "settings__input",
      attrs: { type: "url", placeholder: "Raspberry Pi address, e.g. 192.168.1.20 or 192.168.1.20:8765" },
    });
    this.serverInput.value = settings.serverUrl;
    this.serverInput.addEventListener("change", () => void this.loadLanguages());
    this.languageList = h("div", { class: "settings__languages" });
    this.lookList = h("div", { class: "settings__languages" });
    this.thumbnailList = h("div", { class: "settings__languages" });
    this.thumbnailLabel = h("label", { class: "settings__label", text: "Thumbnails" });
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
      h("label", { class: "settings__label", text: "Look" }),
      this.lookList,
      this.thumbnailLabel,
      this.thumbnailList,
      this.saveButton,
      this.message,
    );
  }

  readonly page = { kind: "settings", title: "Settings" } as const;

  onShow(): void {
    this.updateRows();
    void this.loadLanguages();
  }

  private updateRows(): void {
    this.grid.setRows([1, this.languages.length, LOOKS.length, this.look.thumbnailModes.length, 1]);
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
    if (position.row === 0) this.serverInput.focus();
    if (position.row === 1) {
      this.language = this.languages[position.col].code;
      this.paint();
    }
    if (position.row === 2) {
      this.look = LOOKS[position.col];
      this.updateRows();
    }
    if (position.row === 3) {
      this.thumbnails = this.look.thumbnailModes[position.col].value;
      this.paint();
    }
    if (position.row === 4) void this.save();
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
    this.ctx.saveSettings({
      ...this.ctx.settings(),
      serverUrl: url,
      language: this.language,
      look: this.look.id,
      thumbnails: this.thumbnails,
    });
    this.onSaved(client);
  }

  private paint(): void {
    const position = this.grid.position;
    this.serverInput.classList.toggle("is-focused", position?.row === 0);
    this.saveButton.classList.toggle("is-focused", position?.row === 4);
    const chips = (row: number, items: { label: string; selected: boolean }[]) =>
      items.map(({ label, selected }, i) => {
        const classes = ["chip"];
        if (selected) classes.push("is-selected");
        if (position?.row === row && position.col === i) classes.push("is-focused");
        return h("div", { class: classes.join(" "), text: label });
      });
    this.languageList.replaceChildren(
      ...chips(1, this.languages.map((l) => ({ label: l.native_name, selected: l.code === this.language }))),
    );
    this.lookList.replaceChildren(...chips(2, LOOKS.map((look) => ({ label: look.name, selected: look === this.look }))));
    const modes = this.look.thumbnailModes;
    this.thumbnailLabel.hidden = modes.length === 0;
    this.thumbnailList.replaceChildren(
      ...chips(3, modes.map((mode) => ({ label: mode.label, selected: mode.value === this.thumbnails }))),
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
