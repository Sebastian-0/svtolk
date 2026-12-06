import { vi } from "vitest";
import { ApiClient } from "../src/api/client";
import type { Item, Row, SubtitleStatus } from "../src/api/types";
import type { AppContext } from "../src/app";
import type { Settings } from "../src/settings";
import { Router } from "../src/ui/router";
import { classic } from "../src/looks/classic";
import type { Look } from "../src/looks/look";
import { CatalogTranslator } from "../src/catalog/translator";
import { WatchHistory } from "../src/history";

export function item(overrides: Partial<Item> = {}): Item {
  return {
    kind: "episode",
    id: "e1",
    video_id: "v1",
    title: "Avsnitt 1",
    subtitle: "Bron · Säsong 1 — Avsnitt 1",
    description: "En beskrivning",
    image_url: "https://img/1",
    drm: false,
    path: "/video/e1/bron/avsnitt-1",
    duration_s: 3000,
    season: 1,
    episode: 1,
    show_title: "Bron",
    ...overrides,
  };
}

export function rows(): Row[] {
  return [
    { name: "Populärt", items: [item(), item({ id: "m1", kind: "movie", title: "Die Hard", drm: true })] },
    { name: "Nytt", items: [item({ id: "s1", kind: "show", title: "Bron", video_id: null })] },
  ];
}

export function status(overrides: Partial<SubtitleStatus> = {}): SubtitleStatus {
  return {
    video_id: "v1",
    language: "en",
    state: "done",
    total: 2,
    translated: 2,
    error: null,
    cues: [
      { start_ms: 1000, end_ms: 2000, text: "Hello" },
      { start_ms: 3000, end_ms: 5000, text: "Goodbye\nfor now" },
    ],
    ...overrides,
  };
}

type Routes = Record<string, unknown | ((init?: RequestInit) => unknown)>;

/** An ApiClient whose fetch answers from a map of path → JSON body (or Error to fail). */
export function fakeApi(routes: Routes): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace("http://pi:8000", "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const route = routes[path];
    if (route === undefined) return new Response(JSON.stringify({ detail: "not found" }), { status: 404 });
    const body = typeof route === "function" ? (route as (init?: RequestInit) => unknown)(init) : route;
    if (body instanceof Error) throw body;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  return { api: new ApiClient("http://pi:8000", fetchFn), calls };
}

export function context(
  api: ApiClient,
  settings: Partial<Settings> = {},
  look: Look = classic,
): AppContext & { toasts: string[]; opened: Item[] } {
  let current: Settings = {
    serverUrl: "http://pi:8000",
    language: "en",
    subtitlesOn: true,
    look: look.id,
    thumbnails: "teletext",
    ...settings,
  };
  const root = document.createElement("div");
  const toasts: string[] = [];
  const opened: Item[] = [];
  return {
    api,
    look,
    image: (src) => look.image(src, { api, settings: () => current }),
    router: new Router(root, () => undefined),
    settings: () => current,
    saveSettings: (next) => (current = next),
    toast: (message) => toasts.push(message),
    catalog: new CatalogTranslator(() => api, null),
    history: new WatchHistory(null),
    openItem: (value, _following, fromStart) => opened.push(fromStart ? { ...value, title: `${value.title} (from start)` } : value),
    toasts,
    opened,
  };
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
