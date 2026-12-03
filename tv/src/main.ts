import { ApiClient } from "./api/client";
import type { Item } from "./api/types";
import type { AppContext } from "./app";
import { actionFor, isTypingTarget, registerTvKeys } from "./input/keys";
import { PlayerView } from "./player/player";
import { attachStream } from "./player/stream";
import { type Settings, SettingsStore, defaultServerUrl } from "./settings";
import { h } from "./ui/dom";
import { Router } from "./ui/router";
import { categoriesView, homeView, showView, type Screens } from "./views/screens";
import { SearchView } from "./views/search";
import { SettingsView } from "./views/settings";

const DRM_MESSAGE = "Copy-protected (DRM): SVT only allows this in its own app.";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function exitApp(): void {
  const tizen = (window as unknown as { tizen?: { application?: { getCurrentApplication(): { exit(): void } } } })
    .tizen;
  tizen?.application?.getCurrentApplication().exit();
}

export function start(root: HTMLElement): void {
  const store = new SettingsStore(storage(), {
    serverUrl: defaultServerUrl(window.location),
    language: "en",
    subtitlesOn: true,
  });
  let settings: Settings = store.load();
  const languageNames = new Map<string, string>();
  const toastElement = h("div", { class: "toast" });
  toastElement.hidden = true;
  const views = h("div", { class: "views" });
  root.replaceChildren(views, toastElement);
  let toastTimer: number | undefined;

  const router = new Router(views, exitApp);
  const ctx: AppContext = {
    api: new ApiClient(settings.serverUrl),
    router,
    settings: () => settings,
    saveSettings: (next) => {
      settings = next;
      store.save(next);
    },
    toast: (message) => {
      toastElement.textContent = message;
      toastElement.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toastElement.hidden = true), 3500);
    },
    openItem: (item: Item) => {
      if (item.drm) {
        ctx.toast(DRM_MESSAGE);
      } else if (item.kind === "show") {
        router.push(showView(ctx, item));
      } else {
        const language = languageNames.get(settings.language) ?? settings.language;
        router.push(new PlayerView(ctx, item, attachStream, language));
      }
    },
  };

  const loadLanguages = () =>
    ctx.api
      .config()
      .then((config) => config.languages.forEach((l) => languageNames.set(l.code, l.name)))
      .catch(() => undefined);

  const screens: Screens = {
    search: () => router.push(new SearchView(ctx)),
    categories: () => router.push(categoriesView(ctx)),
    settings: () => router.push(new SettingsView(ctx, () => window.location.reload())),
  };

  if (settings.serverUrl) {
    router.push(homeView(ctx, screens));
    void loadLanguages();
  } else {
    router.push(
      new SettingsView(ctx, (client) => {
        ctx.api = client;
        void loadLanguages();
        router.replace(homeView(ctx, screens));
      }),
    );
  }

  registerTvKeys();
  document.addEventListener("keydown", (event) => {
    const action = actionFor(event);
    if (!action) return;
    if (isTypingTarget(event.target) && action !== "down" && action !== "up" && action !== "back") return;
    event.preventDefault();
    router.handle(action);
  });
}
