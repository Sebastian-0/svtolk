import { androidHost, restartOn } from "./android";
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
import { ProfileSync } from "./sync";
import { formatAirTime, locale, menuLocale, setLocale, t } from "./i18n";
import { h } from "./ui/dom";
import { Router } from "./ui/router";
import { watchAway, whenReachable } from "./away";
import { applyLook, lookById, thumbnailsFor } from "./looks";
import { categoriesView, homeView, showView, type Screens } from "./views/screens";
import { SearchView } from "./views/search";
import { SettingsView } from "./views/settings";

const SPLASH_MAX_MS = 10_000;
/** How long start-up waits for the Pi's copy of the profile, which sets the languages and look. */
const PROFILE_WAIT_MS = 3000;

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
  androidHost()?.exit();
}

export function start(root: HTMLElement): void {
  const store = new SettingsStore(storage(), {
    serverUrl: defaultServerUrl(window.location, typeof __PI_ADDRESS__ === "string" ? __PI_ADDRESS__ : ""),
    language: "en",
    subtitlesOn: true,
    look: "classic",
  });
  const history = new WatchHistory(storage());
  const sync = new ProfileSync(() => app.api, history, () => store.load(), (next) => app.settingsArrived(next));
  const app: Boot = {
    store,
    api: new ApiClient(store.load().serverUrl),
    history,
    sync,
    settingsArrived: (next) => store.save(next),
  };
  if (!store.load().serverUrl) {
    show(root, app, null);
    return;
  }
  const loading = sync.load().catch(() => undefined);
  const waited = new Promise<void>((resolve) => window.setTimeout(resolve, PROFILE_WAIT_MS));
  void Promise.race([loading, waited]).then(() => show(root, app, loading));
  sync.watch();
}

/** What start-up sets up before the screens, so the Pi's profile can be loaded first. */
interface Boot {
  store: SettingsStore;
  api: ApiClient;
  history: WatchHistory;
  sync: ProfileSync;
  /** Settings taken from the Pi; replaced once the screens are up. */
  settingsArrived: (settings: Settings) => void;
}

/** Settings that are applied when the app starts, so changing them needs a restart. */
function needsRestart(a: Settings, b: Settings): boolean {
  return a.menuLanguage !== b.menuLanguage || a.look !== b.look || a.thumbnails !== b.thumbnails;
}

/** `loading` is the Pi's profile at start-up, which may arrive after the first screen. */
function show(root: HTMLElement, app: Boot, loading: Promise<void> | null): void {
  const { store, history, sync } = app;
  let settings: Settings = store.load();
  const started = settings;
  // Only the start-up copy restarts the app; another device's later changes apply at the next start.
  let starting = loading !== null;
  void loading?.then(() => (starting = false));
  app.settingsArrived = (next) => {
    store.save(next);
    const before = settings;
    settings = next;
    if (starting && needsRestart(before, next)) window.location.reload();
  };
  applyLocale(settings);
  const look = lookById(settings.look);
  applyLook(look, thumbnailsFor(look, settings));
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
    // Pictures keep the thumbnail style the app started with, which its stylesheet is set up for.
    image: (src) => look.image(src, { api: ctx.api, settings: () => started }),
    saveSettings: (next) => {
      settings = { ...next, changedAt: Date.now() };
      store.save(settings);
      sync.changed();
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
    history,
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
    settings: () => router.push(new SettingsView(ctx, () => restartOn(settings.serverUrl))),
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
        app.api = client;
        starting = true;
        void sync
          .load(true)
          .catch(() => undefined)
          .then(() => (starting = false));
        sync.watch();
        applyLocale(settings);
        ctx.catalog = catalogFor(() => ctx.api);
        void loadLanguages();
        router.replace(homeView(ctx, screens));
      }),
    );
  }

  history.onChange(() => router.top?.refresh?.());
  let startingOver = false;
  watchAway((shown) => {
    const top = router.top;
    const watching = top instanceof PlayerView && !top.video.paused;
    if (!settings.serverUrl || startingOver || (watching && !shown)) return;
    startingOver = true;
    // The TV wakes before its network does; a start page loaded then would show only an error.
    void whenReachable(() => ctx.api.config()).then((reachable) => {
      startingOver = false;
      if (reachable) router.reset(homeView(ctx, screens));
    });
  });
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
