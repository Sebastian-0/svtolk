import type { AppContext } from "../app";
import type { Category, Details, Item, Row } from "../api/types";
import { categoryCard, menuCard } from "../ui/card";
import { h } from "../ui/dom";
import { BrowseView, type EntryRow, episodeEntry, itemEntry } from "./browse";
import { t } from "../i18n";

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
    fixed: true,
    entries: [
      { card: menuCard(t("search")), select: screens.search },
      { card: menuCard(t("categories")), select: screens.categories },
      { card: menuCard(t("settings")), select: screens.settings },
    ],
  };
  return new BrowseView(async () => [menu, ...itemRows(ctx, await ctx.api.start())], {
    header: ctx.look.brand(),
    className: "view--home",
    page: { kind: "home", title: t("start") },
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
        entries: group.map((category) => ({
          card: categoryCard(category, ctx.look.categoryIcon(category.id) ?? ctx.image(category.image_url)),
          select: open(category),
        })),
      })),
    { title: t("categories"), page: { kind: "categories", title: t("categories") }, grid: true },
  );
}

export function categoryView(ctx: AppContext, category: Category): BrowseView {
  return new BrowseView(async () => itemRows(ctx, await ctx.api.category(category.id)), {
    title: category.name,
    page: { kind: "category", title: category.name, id: category.id },
  });
}

export function fillDetailsHeader(header: HTMLElement, details: Details, image: string | null): void {
  const item = details.item;
  header.replaceChildren(
    image ? h("img", { class: "details__image", attrs: { src: image, alt: "" } }) : "",
    h(
      "div",
      { class: "details__text" },
      details.kicker ? h("p", { class: "details__kicker", text: details.kicker }) : null,
      h("h1", { class: "page-title", text: item.title }),
      item.drm ? h("p", { class: "details__drm", text: t("drmDetails") }) : null,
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
      fillDetailsHeader(header, details, ctx.image(details.item.image_url));
      return details.seasons.map((season) => ({
        title: season.name,
        entries: season.episodes.map((episode) => episodeEntry(ctx, episode)),
      }));
    },
    { header, className: "view--details", page: { kind: "show", title: show.title, id: show.id } },
  );
}
