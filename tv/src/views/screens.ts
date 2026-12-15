import type { AppContext } from "../app";
import type { Category, Details, Item, Row } from "../api/types";
import type { CatalogTranslator } from "../catalog/translator";
import { categoryCard, menuCard } from "../ui/card";
import { h } from "../ui/dom";
import { BrowseView, type EntryRow, episodeEntry, itemEntry } from "./browse";
import { t } from "../i18n";
import { keyIcon } from "../player/keyIcons";
import { isTouch } from "../input/touch";
import { itemActions } from "./itemActions";
import { nextEpisodes } from "../episodes";

export interface Screens {
  search(): void;
  categories(): void;
  settings(): void;
}

function itemRows(ctx: AppContext, rows: Row[]): EntryRow[] {
  return rows.map((row) => ({ title: row.name, entries: row.items.map((item) => itemEntry(ctx, item)) }));
}

function recentRow(ctx: AppContext): EntryRow {
  return {
    title: t("recentlyWatched"),
    ownTitle: true,
    entries: ctx.history.recent().map(({ key, item, following }) => ({
      ...itemEntry(ctx, item),
      select: () => ctx.openItem(item, following),
      actions: () =>
        itemActions(ctx, item, {
          inRecent: true,
          open: (fromStart) => ctx.openItem(item, following, fromStart),
        }),
      key,
    })),
  };
}

const REFRESH_PER_START = 5;

/**
 * Brings a few stored copies in Recently watched and Watch later up to date with
 * SVT, from their pages: changed titles and pictures, credits marked later, and
 * episodes that have come out since.
 */
async function refreshStored(ctx: AppContext, updated: () => void): Promise<void> {
  for (const due of ctx.history.due(REFRESH_PER_START)) {
    let key = due.key;
    try {
      const details = await ctx.api.details(due.path);
      if (details.item.kind === "show") key = ctx.history.refreshShow(details.item, details.seasons) ?? key;
      ctx.history.refreshItem(details.item);
    } catch {
      // Looked up again on a later start.
    }
    ctx.history.checked(key);
    updated();
  }
}

function laterRow(ctx: AppContext): EntryRow {
  return { title: t("watchLater"), ownTitle: true, entries: ctx.history.later().map((item) => itemEntry(ctx, item)) };
}

export function homeView(ctx: AppContext, screens: Screens): BrowseView {
  const menu: EntryRow = {
    fixed: true,
    entries: [
      { card: menuCard(t("search")), select: screens.search },
      { card: menuCard(t("categories")), select: screens.categories },
      { card: menuCard(t("settings")), select: screens.settings },
    ],
  };
  const view = new BrowseView(
    async () => itemRows(ctx, await ctx.api.start()),
    {
      header: ctx.look.brand(),
      className: "view--home",
      page: { kind: "home", title: t("start") },
      catalog: ctx.catalog,
      history: ctx.history,
      compose: (rows) => [menu, recentRow(ctx), laterRow(ctx), ...rows],
    },
  );
  void view.firstLoad.then(() => refreshStored(ctx, () => view.refresh()));
  return view;
}

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

export function categoriesView(ctx: AppContext): BrowseView {
  const open = (category: Category) => () => ctx.router.push(categoryView(ctx, category));
  return new BrowseView(
    async () =>
      chunk(await ctx.api.categories(), 5).map((group) => ({
        entries: group.map((category) => ({
          card: categoryCard(category, ctx.look.categoryIcon(category.id) ?? ctx.image(category.image_url)),
          select: open(category),
        })),
      })),
    { title: t("categories"), page: { kind: "categories", title: t("categories") }, grid: true, catalog: ctx.catalog },
  );
}

export function categoryView(ctx: AppContext, category: Category): BrowseView {
  return new BrowseView(async () => itemRows(ctx, await ctx.api.category(category.id)), {
    title: category.name,
    svtTitle: true,
    page: { kind: "category", title: category.name, id: category.id },
    catalog: ctx.catalog,
    history: ctx.history,
  });
}

export function fillDetailsHeader(
  header: HTMLElement,
  details: Details,
  image: string | null,
  catalog?: CatalogTranslator,
  hint: HTMLElement | null = null,
): void {
  const item = details.item;
  const kicker = details.kicker ? h("p", { class: "details__kicker", text: details.kicker }) : null;
  const translatedTitle = h("p", { class: "details__translation" });
  translatedTitle.hidden = true;
  const description = h("p", { class: "details__description", text: item.description });
  if (catalog) {
    if (kicker && details.kicker) catalog.bind(kicker, details.kicker);
    catalog.bind(description, item.description);
    catalog.whenTranslated(item.title, (translation) => {
      translatedTitle.textContent = translation;
      translatedTitle.hidden = false;
    });
  }
  header.replaceChildren(
    image ? h("img", { class: "details__image", attrs: { src: image, alt: "" } }) : "",
    h(
      "div",
      { class: "details__text" },
      kicker,
      h("h1", { class: "page-title", text: item.title }),
      translatedTitle,
      item.drm ? h("p", { class: "details__drm", text: t("drmDetails") }) : null,
      description,
      hint,
    ),
  );
}

function continueLabel(ctx: AppContext, item: Item): string {
  if (ctx.history.resumeAt(item) > 0) return t("continueTitle", { title: item.title });
  if (ctx.history.progress(item)?.finished) return t("watchAgain", { title: item.title });
  return t("upNext", { title: item.title });
}

function findEntry(rows: EntryRow[], item: Item): { row: number; col: number } | null {
  for (const [row, { entries }] of rows.entries()) {
    const col = entries.findIndex((e) => e.item?.id === item.id);
    if (col >= 0) return { row, col };
  }
  return null;
}

/**
 * A show's page: its description and one row of episodes per season. When the
 * show was watched before, OK on the header continues it.
 */
export function showView(ctx: AppContext, show: Item): BrowseView {
  const header = h("header", { class: "details" }, h("h1", { class: "page-title", text: show.title }));
  const hint = h("p", { class: "details__hint" });
  let rows: EntryRow[] = [];
  /** Null until the page has loaded: opened from an episode, `show` has little more than the title, so it can't go on Watch later. */
  let full: Item | null = null;
  const continuing = () => (isTouch() ? null : ctx.history.forShow(full ?? show));
  return new BrowseView(
    async () => {
      const details = await ctx.api.details(show.path);
      full = details.item;
      ctx.history.refreshShow(details.item, details.seasons);
      const episodes = details.seasons.some((season) => season.episodes.length > 0);
      fillDetailsHeader(header, details, ctx.image(details.item.image_url), ctx.catalog, episodes && !isTouch() ? hint : null);
      return details.seasons.map((season) => ({
        title: season.name,
        entries: season.episodes.map((episode) => episodeEntry(ctx, episode, () => nextEpisodes(details.seasons, episode))),
      }));
    },
    {
      header,
      className: "view--details",
      page: { kind: "show", title: show.title, id: show.id },
      catalog: ctx.catalog,
      headerStop: true,
      history: ctx.history,
      compose: (loaded) => {
        rows = loaded;
        const recent = continuing();
        const below = h("span", { class: "details__hint-item" }, keyIcon("down"), t("episodesBelow"));
        const more = h("span", { class: "details__hint-item", text: t("holdForMore") });
        hint.replaceChildren(
          ...(recent ? [h("span", { class: "details__hint-item details__hint-play" }, keyIcon("play"), continueLabel(ctx, recent.item))] : []),
          below,
          more,
        );
        return loaded;
      },
      enterAt: (shown) => {
        const recent = continuing();
        return recent ? findEntry(shown, recent.item) : null;
      },
      headerActions: () => (full ? { title: full.title, choices: itemActions(ctx, full) } : null),
      onHeaderEnter: () => {
        const recent = continuing();
        if (!recent) return false;
        const at = findEntry(rows, recent.item);
        if (at) rows[at.row].entries[at.col].select();
        else ctx.openItem(recent.item, recent.following);
        return true;
      },
    },
  );
}
