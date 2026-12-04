import { h } from "../ui/dom";
import type { Look, Page, PageKind } from "./look";
import { iconDataUri, iconFor } from "./teletextIcons";

const FIRST_PAGE: Record<PageKind, number> = {
  home: 100,
  categories: 200,
  category: 201,
  search: 300,
  show: 400,
  settings: 999,
  player: 888,
};

/** How many numbers a kind with many pages (categories, shows) spreads over. */
const SPREAD: Partial<Record<PageKind, number>> = { category: 99, show: 400 };

function hash(value: string): number {
  let result = 0;
  for (let i = 0; i < value.length; i++) result = (result * 31 + value.charCodeAt(i)) >>> 0;
  return result;
}

/** Text-TV style page number; the same show always gets the same one. */
export function pageNumber(page: Page): number {
  const first = FIRST_PAGE[page.kind];
  const spread = SPREAD[page.kind];
  return spread && page.id ? first + (hash(page.id) % spread) : first;
}

const DAYS = ["Sön", "Mån", "Tis", "Ons", "Tor", "Fre", "Lör"];
const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const two = (n: number) => String(n).padStart(2, "0");

export function teletextClock(date: Date): string {
  const day = `${DAYS[date.getDay()]} ${two(date.getDate())} ${MONTHS[date.getMonth()]}`;
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

const clocks = new Set<HTMLElement>();
let ticking: number | undefined;

function tick(): void {
  for (const clock of clocks) {
    if (!clock.isConnected) clocks.delete(clock);
    else clock.textContent = teletextClock(new Date());
  }
  if (clocks.size === 0) {
    window.clearInterval(ticking);
    ticking = undefined;
  }
}

function clock(): HTMLElement {
  const element = h("span", { class: "pagebar__clock", text: teletextClock(new Date()) });
  clocks.add(element);
  if (ticking === undefined) ticking = window.setInterval(tick, 1000);
  return element;
}

function logo(className: string): HTMLElement {
  return h(
    "h1",
    { class: className, attrs: { "aria-label": "SVTolk" } },
    h("span", { class: "logo__s", text: "S" }),
    h("span", { class: "logo__v", text: "V" }),
    h("span", { class: "logo__t", text: "T" }),
    h("span", { class: "logo__rest", text: "olk" }),
  );
}

/** "Söker sida 100…" with a page counter that ticks like teletext hunting for a page. */
function searchingLine(): HTMLElement {
  const counter = h("span", { class: "splash__counter", text: "P101" });
  let page = 101;
  const timer = window.setInterval(() => {
    if (!counter.isConnected) {
      window.clearInterval(timer);
      return;
    }
    page = page >= 899 ? 101 : page + 7;
    counter.textContent = `P${page}`;
  }, 90);
  return h("p", { class: "splash__searching" }, "Söker sida 100… ", counter);
}

export const svtolk: Look = {
  id: "svtolk",
  name: "SVTolk (Text-TV)",
  className: "look-svtolk",
  thumbnailModes: [
    { value: "teletext", label: "Text-TV" },
    { value: "pixel", label: "Pixel" },
    { value: "original", label: "Original" },
  ],
  image(src, ctx) {
    const mode = ctx.settings().thumbnails;
    if (!src || mode === "original") return src;
    return ctx.api.thumbnailUrl(src, mode);
  },
  categoryIcon: (categoryId) => iconDataUri(iconFor(categoryId)),
  brand: () =>
    h("div", { class: "brand" }, logo("brand__logo"), h("p", { class: "brand__tagline", text: "SVT Play, tolkat. Sida 100." })),
  splash: () => h("div", { class: "splash" }, logo("splash__logo"), searchingLine()),
  pageBar(page) {
    return h(
      "div",
      { class: "pagebar" },
      h("span", { class: "pagebar__number", text: `P${pageNumber(page)}` }),
      h("span", { class: "pagebar__app", text: "SVTolk" }),
      h("span", { class: "pagebar__title", text: page.title }),
      page.kind === "player" ? null : clock(),
    );
  },
};
