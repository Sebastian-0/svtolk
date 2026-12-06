import { ApiClient } from "./api/client";
import type { Item, Language } from "./api/types";
import type { AppContext } from "./app";
import { actionFor, isTypingTarget, registerTvKeys } from "./input/keys";
import { OkHold } from "./input/hold";
import { backButton, bindBackGesture, detectTouch } from "./input/touch";
import { PlayerView } from "./player/player";
import { attachStream } from "./player/stream";
import { type Settings, SettingsStore, defaultServerUrl } from "./settings";
import { airsAt } from "./ui/card";
import { CatalogTranslator } from "./catalog/translator";
import { WatchHistory } from "./history";
import { formatAirTime, locale, menuLocale, setLocale, t } from "./i18n";
import { h } from "./ui/dom";
import { Router } from "./ui/router";
import { applyLook, lookById } from "./looks";
import { categoriesView, homeView, showView, type Screens } from "./views/screens";
import { SearchView } from "./views/search";
import { SettingsView } from "./views/settings";

const SPLASH_MAX_MS = 10_000;

/** Set at build time from the PI_ADDRESS environment variable; see build.mjs. */
declare const __PI_ADDRESS__: string;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function applyLocale(settings: Settings): void {
  const locale = menuLocale(settings.menuLanguage);
  setLocale(locale);
  document.documentElement.lang = locale;
}

/** SVT's text is already Swedish, so Swedish menus need no translation. */
function catalogFor(api: () => ApiClient): CatalogTranslator {
  return new CatalogTranslator(api, locale() === "sv" ? null : locale());
}

/** Lifts a toast clear of the info panel when one is showing, so it doesn't cover it. */
function aboveInfoPanel(views: HTMLElement): string {
  const panel = [...views.querySelectorAll<HTMLElement>(".view:not([hidden]) .info:not([hidden])")].pop();
  if (!panel) return "";
  return `${window.innerHeight - panel.getBoundingClientRect().top + 16}px`;
}

function exitApp(): void {
  const tizen = (window as unknown as { tizen?: { application?: { getCurrentApplication(): { exit(): void } } } })
    .tizen;
  tizen?.application?.getCurrentApplication().exit();
}

export function start(root: HTMLElement): void {
  const store = new SettingsStore(storage(), {
    serverUrl: defaultServerUrl(window.location, typeof __PI_ADDRESS__ === "string" ? __PI_ADDRESS__ : ""),
    language: "en",
    subtitlesOn: true,
    look: "svtolk",
    thumbnails: "original",
  });
  let settings: Settings = store.load();
  applyLocale(settings);
  const look = lookById(settings.look);
  applyLook(look, settings.thumbnails);
  let languages: Language[] = [];
  const toastElement = h("div", { class: "toast" });
  toastElement.hidden = true;
  const views = h("div", { class: "views" });
  root.replaceChildren(views, toastElement);
  let toastTimer: number | undefined;

  const touch = detectTouch();
  const router: Router = new Router(views, exitApp, (view) => {
    const bar = view.page ? look.pageBar(view.page) : null;
    if (bar) view.element.prepend(bar);
    if (touch && router.depth > 1) view.element.append(backButton(router));
  });
  if (touch) bindBackGesture(router, () => root.querySelector(".splash") !== null);
  const ctx: AppContext = {
    api: new ApiClient(settings.serverUrl),
    router,
    settings: () => settings,
    look,
    image: (src) => look.image(src, { api: ctx.api, settings: () => settings }),
    saveSettings: (next) => {
      settings = next;
      store.save(next);
    },
    toast: (message, tone = "info") => {
      toastElement.textContent = message;
      toastElement.className = `toast toast--${tone}`;
      toastElement.style.bottom = aboveInfoPanel(views);
      toastElement.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toastElement.hidden = true), 3500);
    },
    catalog: catalogFor(() => ctx.api),
    history: new WatchHistory(storage()),
    openItem: (item: Item, following: Item[] = [], fromStart = false) => {
      const airs = airsAt(item);
      if (item.drm) {
        ctx.toast(t("drmToast"), "error");
      } else if (airs) {
        ctx.toast(t("notOutYet", { when: formatAirTime(airs) }), "warning");
      } else if (item.kind === "show") {
        router.push(showView(ctx, item));
      } else {
        router.push(new PlayerView(ctx, item, attachStream, () => languages, undefined, following, fromStart));
      }
    },
  };

  const loadLanguages = () =>
    ctx.api
      .config()
      .then((config) => (languages = config.languages))
      .catch(() => undefined);

  const screens: Screens = {
    search: () => router.push(new SearchView(ctx)),
    categories: () => router.push(categoriesView(ctx)),
    settings: () => router.push(new SettingsView(ctx, () => window.location.reload())),
  };

  if (settings.serverUrl) {
    const home = homeView(ctx, screens);
    const splash = look.splash();
    root.append(splash);
    router.push(home);
    const dismiss = () => {
      if (splash.classList.contains("is-leaving")) return;
      splash.classList.add("is-leaving");
      splash.addEventListener("transitionend", () => splash.remove(), { once: true });
      window.setTimeout(() => splash.remove(), 1000);
    };
    void home.firstLoad.then(dismiss);
    window.setTimeout(dismiss, SPLASH_MAX_MS);
    void loadLanguages();
  } else {
    router.push(
      new SettingsView(ctx, (client) => {
        if (store.load().serverUrl === settings.serverUrl) {
          window.location.reload();
          return;
        }
        ctx.api = client;
        applyLocale(settings);
        ctx.catalog = catalogFor(() => ctx.api);
        void loadLanguages();
        router.replace(homeView(ctx, screens));
      }),
    );
  }

  registerTvKeys();
  const hold = new OkHold((action) => router.handle(action));
  document.addEventListener("keydown", (event) => {
    const action = actionFor(event);
    if (!action) return;
    if (root.querySelector(".splash")) {
      event.preventDefault();
      return;
    }
    if (isTypingTarget(event.target) && action !== "down" && action !== "up" && action !== "back") return;
    event.preventDefault();
    if (!toastElement.hidden) {
      window.clearTimeout(toastTimer);
      toastElement.hidden = true;
    }
    if (hold.keydown(action, router.top?.wantsHold?.() ?? false)) return;
    router.handle(action);
  });
  window.addEventListener("blur", () => hold.cancel());
  document.addEventListener("visibilitychange", () => hold.cancel());
  document.addEventListener("keyup", (event) => {
    const action = actionFor(event);
    if (action && hold.keyup(action)) event.preventDefault();
  });
}
