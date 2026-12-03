import type { AppContext } from "../app";
import type { Category, Details, Item, Row } from "../api/types";
import { categoryCard, menuCard } from "../ui/card";
import { h } from "../ui/dom";
import { BrowseView, type EntryRow, itemEntry } from "./browse";

export interface Screens {
  search(): void;
  categories(): void;
  settings(): void;
}

function itemRows(ctx: AppContext, rows: Row[]): EntryRow[] {
  return rows.map((row) => ({ title: row.name, entries: row.items.map((item) => itemEntry(ctx, item)) }));
}

export function homeView(ctx: AppContext, screens: Screens): BrowseView {
  const menu: EntryRow = {
    entries: [
      { card: menuCard("Search"), select: screens.search },
      { card: menuCard("Categories"), select: screens.categories },
      { card: menuCard("Settings"), select: screens.settings },
    ],
  };
  return new BrowseView(async () => [menu, ...itemRows(ctx, await ctx.api.start())], {
    title: "SVT Play",
    className: "view--home",
  });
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
        entries: group.map((category) => ({ card: categoryCard(category), select: open(category) })),
      })),
    { title: "Categories" },
  );
}

export function categoryView(ctx: AppContext, category: Category): BrowseView {
  return new BrowseView(async () => itemRows(ctx, await ctx.api.category(category.id)), {
    title: category.name,
  });
}

export function fillDetailsHeader(header: HTMLElement, details: Details): void {
  const item = details.item;
  header.replaceChildren(
    item.image_url ? h("img", { class: "details__image", attrs: { src: item.image_url, alt: "" } }) : "",
    h(
      "div",
      { class: "details__text" },
      h("h1", { class: "page-title", text: item.title }),
      item.drm ? h("p", { class: "details__drm", text: "Copy-protected (DRM): can't be played in this app" }) : null,
      h("p", { class: "details__description", text: item.description }),
    ),
  );
}

/** A show's page: its description and one row of episodes per season. */
export function showView(ctx: AppContext, show: Item): BrowseView {
  const header = h("header", { class: "details" }, h("h1", { class: "page-title", text: show.title }));
  return new BrowseView(
    async () => {
      const details = await ctx.api.details(show.path);
      fillDetailsHeader(header, details);
      return details.seasons.map((season) => ({
        title: season.name,
        entries: season.episodes.map((episode) => itemEntry(ctx, episode)),
      }));
    },
    { header, className: "view--details" },
  );
}
