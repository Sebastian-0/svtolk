import type { ApiClient } from "./api/client";
import type { Item } from "./api/types";
import type { CatalogTranslator } from "./catalog/translator";
import type { WatchHistory } from "./history";
import type { Look } from "./looks/look";
import type { Settings } from "./settings";
import type { Router } from "./ui/router";

export type ToastTone = "info" | "warning" | "error";

/** What every view may use; built once in main.ts. */
export interface AppContext {
  api: ApiClient;
  router: Router;
  settings(): Settings;
  saveSettings(settings: Settings): void;
  /** A short message; `tone` colours it, e.g. red for DRM. */
  toast(message: string, tone?: ToastTone): void;
  look: Look;
  /** The picture to show for an SVT image in the active look. */
  image(src: string | null): string | null;
  /** Translates SVT's own text into the menu language. */
  catalog: CatalogTranslator;
  /** What was watched and how far, on this TV only. */
  history: WatchHistory;
  /**
   * Opens a show's page, or plays an episode, movie or clip; `following` are the
   * episodes after it, for Next episode. A video resumes where it was left unless `fromStart`.
   */
  openItem(item: Item, following?: Item[], fromStart?: boolean): void;
}
