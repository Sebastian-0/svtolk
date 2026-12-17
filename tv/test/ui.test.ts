import { describe, expect, it, vi } from "vitest";
import { itemCard, renderCard, blurb } from "../src/ui/card";
import { RowsBrowser } from "../src/ui/rows";
import { Router, type View } from "../src/ui/router";
import { BrowseView } from "../src/views/browse";
import { categoriesView, homeView, showView } from "../src/views/screens";
import { nextEpisodes } from "../src/episodes";
import { SearchView } from "../src/views/search";
import { SettingsView } from "../src/views/settings";
import { context, fakeApi, flush, item, rows } from "./helpers";

function fakeView(name: string, handles = false): View & { events: string[] } {
  const events: string[] = [];
  return {
    element: Object.assign(document.createElement("div"), { id: name }),
    events,
    onAction: (action) => {
      events.push(action);
      return handles;
    },
    onShow: () => events.push("show"),
    onHide: () => events.push("hide"),
    destroy: () => events.push("destroy"),
  };
}

describe("Router", () => {
  it("shows only the top view and pops on unhandled back", () => {
    const root = document.createElement("div");
    const exit = vi.fn();
    const router = new Router(root, exit);
    const a = fakeView("a");
    const b = fakeView("b");
    router.push(a);
    router.push(b);
    expect(a.element.hidden).toBe(true);

    router.handle("back");
    expect(b.events).toEqual(["show", "back", "hide", "destroy"]);
    expect(root.contains(b.element)).toBe(false);
    expect(a.element.hidden).toBe(false);

    router.handle("back");
    expect(exit).toHaveBeenCalledOnce();
  });

  it("closes every view when starting over", () => {
    const root = document.createElement("div");
    const router = new Router(root, vi.fn());
    const a = fakeView("a");
    const b = fakeView("b");
    const fresh = fakeView("fresh");
    router.push(a);
    router.push(b);
    router.reset(fresh);
    expect(a.events.filter((e) => e === "hide")).toHaveLength(1);
    expect(a.events).toContain("destroy");
    expect(b.events).toEqual(["show", "hide", "destroy"]);
    expect(router.depth).toBe(1);
    expect(router.top).toBe(fresh);
    expect([...root.children]).toEqual([fresh.element]);
  });

  it("leaves back to views that handle it", () => {
    const router = new Router(document.createElement("div"), vi.fn());
    router.push(fakeView("a"));
    router.push(fakeView("b", true));
    router.handle("back");
    expect(router.depth).toBe(2);
  });
});

describe("cards", () => {
  it("greys out DRM items with a badge", () => {
    const card = renderCard(itemCard(item({ drm: true })));
    expect(card.classList.contains("card--blocked")).toBe(true);
    expect(card.getAttribute("aria-disabled")).toBe("true");
    expect(card.querySelector(".card__badge")?.textContent).toBe("DRM");
  });

  it("marks items that haven't aired with an Upcoming badge and the air time", () => {
    const soon = new Date(Date.now() + 3 * 86_400_000);
    soon.setHours(19, 30, 0, 0);
    const card = renderCard(itemCard(item({ available_from: soon.toISOString() })));

    expect(card.classList.contains("card--blocked")).toBe(true);
    expect(card.classList.contains("card--upcoming")).toBe(true);
    expect(card.querySelector(".card__badge")?.textContent).toBe("Upcoming");
    expect(card.querySelector(".card__subtitle")?.textContent).toMatch(/^Airs \w{3} \d+ \w{3} 19:30 · 50 min$/);
  });

  it("treats an air time that has passed as a normal item", () => {
    const card = renderCard(itemCard(item({ available_from: new Date(Date.now() - 60_000).toISOString() })));
    expect(card.classList.contains("card--blocked")).toBe(false);
  });

  it("keeps a card's description to its opening, which is all a card shows", () => {
    const long =
      "Kristdemokraternas partiledare Ebba Busch blir utrikesminister i Ulf Kristerssons nya regering. Det uppger en källa till TT, som också berättar mer.\n\n– Hon kommer att höras mer.";
    expect(blurb(long)).toBe("Kristdemokraternas partiledare Ebba Busch blir utrikesminister i Ulf Kristerssons nya regering.");
    expect(blurb("Följ det svenska längdlandslaget\nbakom kulisserna")).toBe("Följ det svenska längdlandslaget");
    expect(blurb("ord ".repeat(60))).toMatch(/^(ord ){30,}?ord…$/);
  });

  it("shows subtitle and duration for normal items", () => {
    const card = renderCard(itemCard(item()));
    expect(card.classList.contains("card--blocked")).toBe(false);
    expect(card.querySelector(".card__subtitle")?.textContent).toBe("Bron · Säsong 1 — Avsnitt 1 · 50 min");
  });
});

describe("RowsBrowser", () => {
  it("renders long rows lazily and selects the focused card", () => {
    const selected: [number, number][] = [];
    const browser = new RowsBrowser((r, c) => selected.push([r, c]));
    const many = Array.from({ length: 100 }, (_, i) => ({ title: `#${i}` }));
    browser.setRows([{ title: "A", cards: many }, { cards: [{ title: "x" }] }]);

    const firstTrack = browser.element.querySelector(".row__track")!;
    expect(firstTrack.children.length).toBe(16);
    for (let i = 0; i < 20; i++) browser.onAction("right");
    expect(firstTrack.children.length).toBeGreaterThanOrEqual(32);
    expect(firstTrack.querySelector(".is-focused")?.textContent).toBe("#20");

    browser.onAction("down");
    browser.onAction("enter");
    expect(selected).toEqual([[1, 0]]);
    expect(browser.onAction("down")).toBe(false);
  });

  it("focuses a tapped card and opens it on a second tap", () => {
    const selected: [number, number][] = [];
    const browser = new RowsBrowser((r, c) => selected.push([r, c]));
    browser.setRows([{ cards: [{ title: "a" }, { title: "b" }] }]);
    const cards = browser.element.querySelectorAll<HTMLElement>(".card");

    cards[0].click();
    expect(selected).toEqual([]);
    cards[1].click();
    expect(browser.position).toEqual({ row: 0, col: 1 });
    expect(selected).toEqual([]);
    cards[1].click();
    expect(selected).toEqual([[0, 1]]);
  });

  it("opens cards with nothing to describe on the first tap", () => {
    const selected: [number, number][] = [];
    const browser = new RowsBrowser((r, c) => selected.push([r, c]), null, { opensOnFirstTap: (_r, c) => c === 1 });
    browser.setRows([{ cards: [{ title: "described" }, { title: "menu" }] }]);
    const cards = browser.element.querySelectorAll<HTMLElement>(".card");

    cards[0].click();
    cards[1].click();
    expect(selected).toEqual([[0, 1]]);
  });

  it("opens on a single tap only after a tap focused the card", () => {
    const selected: [number, number][] = [];
    const browser = new RowsBrowser((r, c) => selected.push([r, c]));
    browser.setRows([{ cards: [{ title: "a" }, { title: "b" }] }]);
    const cards = browser.element.querySelectorAll<HTMLElement>(".card");

    cards[1].click();
    browser.forgetTap();
    cards[1].click();
    expect(selected).toEqual([]);
    browser.focus(0, 0);
    cards[0].click();
    expect(selected).toEqual([]);
  });

  it("scrolls the header away with the rows", () => {
    const header = document.createElement("header");
    const browser = new RowsBrowser(() => undefined, header);
    browser.setRows([{ cards: [{ title: "a" }] }]);
    expect(header.parentElement?.classList.contains("rows__body")).toBe(true);
  });

  describe("with the header as a focus stop", () => {
    const make = () => {
      const header = document.createElement("header");
      const selected: Array<[number, number]> = [];
      const headerFocus = vi.fn();
      const browser = new RowsBrowser((r, c) => selected.push([r, c]), header, {
        headerStop: true,
        onHeaderFocus: headerFocus,
      });
      browser.setRows([{ cards: [{ title: "a" }, { title: "b" }] }, { cards: [{ title: "c" }] }]);
      return { browser, header, selected, headerFocus };
    };

    it("opens on the header, scrolled to the top", () => {
      const { browser, header, headerFocus } = make();

      expect(browser.position).toBeNull();
      expect(header.classList.contains("is-focused")).toBe(true);
      expect(browser.element.querySelector(".card.is-focused")).toBeNull();
      expect(headerFocus).toHaveBeenCalled();
    });

    it("moves to the first row on down or OK without opening anything", () => {
      for (const action of ["down", "enter"] as const) {
        const { browser, header, selected } = make();
        expect(browser.onAction(action)).toBe(true);
        expect(browser.position).toEqual({ row: 0, col: 0 });
        expect(header.classList.contains("is-focused")).toBe(false);
        expect(selected).toEqual([]);
      }
    });

    it("comes back to the header from the first row, and returns to the same card", () => {
      const { browser, header } = make();
      browser.onAction("down");
      browser.onAction("right");
      browser.onAction("down");

      browser.onAction("up");
      expect(browser.position).toEqual({ row: 0, col: 1 });
      expect(browser.onAction("up")).toBe(true);
      expect(browser.position).toBeNull();
      expect(header.classList.contains("is-focused")).toBe(true);
      expect((browser.element.querySelector(".rows__body") as HTMLElement).style.transform).toBe("translateY(0px)");

      expect(browser.onAction("up")).toBe(false);
      expect(browser.onAction("left")).toBe(false);
      browser.onAction("down");
      expect(browser.position).toEqual({ row: 0, col: 1 });
    });

    it("is not a stop on touch screens, which scroll natively", () => {
      document.documentElement.classList.add("touch");
      try {
        const { browser, header } = make();
        expect(browser.position).toEqual({ row: 0, col: 0 });
        expect(browser.onAction("up")).toBe(false);
        expect(header.classList.contains("is-focused")).toBe(false);
      } finally {
        document.documentElement.classList.remove("touch");
      }
    });
  });

  it("keeps drawn cards that didn't change, drawing again only the ones that did", () => {
    const browser = new RowsBrowser(() => undefined);
    browser.setRows([{ title: "A", cards: [{ title: "1" }, { title: "2" }] }, { title: "B", cards: [{ title: "3" }] }]);
    const [one, two, three] = browser.element.querySelectorAll(".card");
    browser.focus(0, 1);

    browser.setRows([
      { title: "New", cards: [{ title: "0" }] },
      { title: "A", cards: [{ title: "1" }, { title: "2", seen: true }] },
      { title: "B", cards: [{ title: "3" }] },
    ]);
    const cards = [...browser.element.querySelectorAll(".card")];
    expect(cards.map((c) => c.querySelector(".card__title")?.textContent)).toEqual(["0", "1", "2", "3"]);
    expect(cards[1]).toBe(one);
    expect(cards[2]).not.toBe(two);
    expect(cards[2].querySelector(".card__seen")).not.toBeNull();
    expect(cards[3]).toBe(three);
  });

  it("leaves no old rows behind when a row's cards change in number, or rows share a title", () => {
    const browser = new RowsBrowser(() => undefined);
    const titles = () => [...browser.element.querySelectorAll(".row")].map((r) => `${r.querySelector(".row__title")?.textContent}:${r.querySelectorAll(".card").length}`);
    browser.setRows([{ title: "Later", cards: [{ title: "1" }] }, { title: "Same", cards: [{ title: "a" }] }, { title: "Same", cards: [{ title: "b" }] }]);
    browser.setRows([{ title: "Later", cards: [{ title: "1" }, { title: "2" }] }, { title: "Same", cards: [{ title: "a" }] }, { title: "Same", cards: [{ title: "b" }] }]);
    browser.setRows([{ title: "Later", cards: [{ title: "2" }] }, { title: "Same", cards: [{ title: "a" }] }, { title: "Same", cards: [{ title: "c" }, { title: "d" }] }]);
    expect(titles()).toEqual(["Later:1", "Same:1", "Same:2"]);
  });

  it("passes SVT's row titles to be translated, but not the app's own", () => {
    const svtText = vi.fn((element: HTMLElement, text: string) => void (element.textContent = text));
    const browser = new RowsBrowser(() => undefined, null, { svtText });
    browser.setRows([
      { title: "Populärt", cards: [] },
      { title: "Recently watched", ownTitle: true, cards: [] },
    ]);
    expect(svtText.mock.calls.map((c) => c[1])).toEqual(["Populärt"]);
    expect(browser.element.textContent).toContain("Recently watched");
  });

  it("never slides a fixed row sideways", () => {
    const browser = new RowsBrowser(() => undefined);
    browser.setRows([{ cards: [{ title: "a" }, { title: "b" }, { title: "c" }], fixed: true }]);
    const track = browser.element.querySelector<HTMLElement>(".row__track")!;
    Object.defineProperty(track.children[2], "offsetLeft", { value: 600 });

    browser.onAction("right");
    browser.onAction("right");

    expect(browser.position).toEqual({ row: 0, col: 2 });
    expect(track.style.transform).toBe("");
  });

  describe("as a grid", () => {
    const layout = (element: Element, box: { top: number; height: number }) => {
      const rect = { top: box.top, height: box.height, bottom: box.top + box.height } as DOMRect;
      Object.defineProperty(element, "getBoundingClientRect", { value: () => rect });
    };
    const screen = (browser: RowsBrowser, height: number) =>
      Object.defineProperty(browser.element, "clientHeight", { value: height });
    const fiveWide = () => Array.from({ length: 5 }, (_, i) => ({ title: `#${i}` }));
    const transform = (element: Element | null) => (element as HTMLElement | null)?.style.transform ?? "";

    it("never slides rows sideways and stays put while everything fits", () => {
      const browser = new RowsBrowser(() => undefined, null, { grid: true });
      browser.setRows([{ cards: fiveWide() }, { cards: fiveWide() }]);
      screen(browser, 1000);
      layout(browser.element.querySelector(".rows__body")!, { top: 50, height: 600 });
      browser.element.querySelectorAll(".row").forEach((row, i) => layout(row, { top: 50 + i * 300, height: 280 }));

      for (const key of ["right", "right", "right", "down", "right"] as const) browser.onAction(key);

      expect(browser.position).toEqual({ row: 1, col: 4 });
      for (const track of browser.element.querySelectorAll(".row__track")) expect(transform(track)).toBe("");
      expect(transform(browser.element.querySelector(".rows__body"))).toBe("translateY(0px)");
    });

    it("scrolls just enough to show a row that is off screen", () => {
      const browser = new RowsBrowser(() => undefined, null, { grid: true });
      browser.setRows([{ cards: fiveWide() }, { cards: fiveWide() }, { cards: fiveWide() }]);
      screen(browser, 500);
      const body = browser.element.querySelector(".rows__body")!;
      layout(body, { top: 50, height: 880 });
      browser.element.querySelectorAll(".row").forEach((row, i) => layout(row, { top: 50 + i * 300, height: 280 }));
      const steps: string[] = [];

      for (const key of ["down", "down", "up", "up"] as const) {
        browser.onAction(key);
        steps.push(transform(body));
      }

      expect(steps).toEqual(["translateY(-80px)", "translateY(-380px)", "translateY(-300px)", "translateY(0px)"]);
    });

    it("leaves room for the last row's bottom margin", () => {
      const browser = new RowsBrowser(() => undefined, null, { grid: true });
      browser.setRows([{ cards: fiveWide() }, { cards: fiveWide() }]);
      screen(browser, 500);
      layout(browser.element.querySelector(".rows__body")!, { top: 0, height: 580 });
      browser.element.querySelectorAll(".row").forEach((row, i) => {
        layout(row, { top: i * 300, height: 280 });
        (row as HTMLElement).style.marginBottom = "20px";
      });

      browser.onAction("down");

      expect(transform(browser.element.querySelector(".rows__body"))).toBe("translateY(-100px)");
    });

    it("returns to the wanted column after passing through a shorter row", () => {
      const browser = new RowsBrowser(() => undefined, null, { grid: true });
      browser.setRows([{ cards: fiveWide() }, { cards: fiveWide().slice(0, 2) }, { cards: fiveWide() }]);

      for (const key of ["right", "right", "right", "right", "down"] as const) browser.onAction(key);
      expect(browser.position).toEqual({ row: 1, col: 1 });
      browser.onAction("down");
      expect(browser.position).toEqual({ row: 2, col: 4 });
      browser.onAction("up");
      browser.onAction("up");
      expect(browser.position).toEqual({ row: 0, col: 4 });
    });
  });
});

describe("nextEpisodes", () => {
  const season = (name: string, n: number, count = 3) => ({
    name,
    episodes: Array.from({ length: count }, (_, i) => item({ id: `s${n}e${i + 1}`, episode: i + 1 })),
  });

  it("lists the rest of the season, then the numbered seasons after it in order", () => {
    const seasons = [season("Säsong 2", 2, 2), season("Säsong 1", 1), season("Säsong 3", 3, 1)];
    const ids = (from: string) => nextEpisodes(seasons, item({ id: from })).map((e) => e.id);
    expect(ids("s1e2")).toEqual(["s1e3", "s2e1", "s2e2", "s3e1"]);
    expect(ids("s3e1")).toEqual([]);
  });

  it("doesn't run from a season into specials, or out of one", () => {
    const seasons = [season("Säsong 6", 6, 2), season("Julspecial säsong 6", 7, 1)];
    expect(nextEpisodes(seasons, item({ id: "s6e2" }))).toEqual([]);
    expect(nextEpisodes(seasons, item({ id: "s7e1" }))).toEqual([]);
  });

  it("stops at a season that can't be followed instead of skipping it", () => {
    const outOfOrder = { name: "Säsong 2", episodes: season("Säsong 2", 2).episodes.reverse() };
    expect(nextEpisodes([season("Säsong 1", 1, 1), outOfOrder, season("Säsong 3", 3)], item({ id: "s1e1" }))).toEqual([]);
    expect(nextEpisodes([season("Säsong 1", 1, 1), season("Säsong 3", 3)], item({ id: "s1e1" }))).toEqual([]);
  });

  it("follows the section an episode can be followed in when it is listed twice", () => {
    const latest = { name: "Senaste", episodes: season("Säsong 1", 1).episodes.reverse() };
    expect(nextEpisodes([latest, season("Säsong 1", 1)], item({ id: "s1e2" })).map((e) => e.id)).toEqual(["s1e3"]);
  });

  it("offers nothing for seasons out of watching order, or episodes not listed", () => {
    const reversed = { name: "Säsong 1", episodes: season("Säsong 1", 1).episodes.reverse() };
    expect(nextEpisodes([reversed], item({ id: "s1e3" }))).toEqual([]);
    const unnumbered = { name: "Nyheter", episodes: [item({ id: "a", episode: null }), item({ id: "b", episode: null })] };
    expect(nextEpisodes([unnumbered], item({ id: "a" }))).toEqual([]);
    expect(nextEpisodes([season("Säsong 1", 1)], item({ id: "x" }))).toEqual([]);
  });
});

describe("screens", () => {
  it("home shows a menu row then SVT's rows, and opens items", async () => {
    const { api } = fakeApi({ "/api/catalog/start": rows() });
    const ctx = context(api);
    const screens = { search: vi.fn(), categories: vi.fn(), settings: vi.fn() };
    const view = homeView(ctx, screens);
    view.onShow();
    await flush();

    const titles = [...view.element.querySelectorAll(".row__title")].map((e) => e.textContent);
    expect(titles).toEqual(["Populärt", "Nytt"]);
    expect(view.element.querySelectorAll(".card--blocked").length).toBe(1);

    view.onAction("right");
    view.onAction("enter");
    expect(screens.categories).toHaveBeenCalled();

    view.onAction("down");
    view.onAction("right");
    view.onAction("enter");
    expect(ctx.opened.map((i) => i.title)).toEqual(["Die Hard"]);
  });

  it("settles firstLoad whether loading works or fails", async () => {
    const { api } = fakeApi({ "/api/catalog/start": new TypeError("down") });
    const failing = new BrowseView(async () => (await api.start()).map((r) => ({ title: r.name, entries: [] })));
    failing.onShow();
    await expect(failing.firstLoad).resolves.toBeUndefined();

    const working = new BrowseView(async () => []);
    working.onShow();
    await expect(working.firstLoad).resolves.toBeUndefined();
  });

  it("shows an error and retries on OK", async () => {
    let fail = true;
    const { api } = fakeApi({ "/api/catalog/start": () => (fail ? new TypeError("x") : rows()) });
    const view = new BrowseView(async () => (await api.start()).map((r) => ({ title: r.name, entries: [] })));
    view.onShow();
    await flush();
    expect(view.element.textContent).toContain("Could not load");

    fail = false;
    view.onAction("enter");
    await flush();
    expect(view.element.textContent).not.toContain("Could not load");
  });

  it("show page lists seasons and marks DRM", async () => {
    const show = item({ id: "s1", kind: "show", title: "Torpeden", path: "/torpeden", drm: true, video_id: null });
    const details = {
      item: show,
      seasons: [{ name: "Säsong 1", episodes: [item({ drm: true }), item({ id: "e2", title: "Mordet på ön", episode: 2 })] }],
      kicker: "Brittisk actionthriller · 2025",
    };
    const { api } = fakeApi({ "/api/catalog/details?path=%2Ftorpeden": details });
    const view = showView(context(api), show);
    view.onShow();
    await flush();

    expect(view.element.querySelector(".details__drm")).not.toBeNull();
    expect(view.element.querySelector(".row__title")?.textContent).toBe("Säsong 1");
    expect(view.element.querySelector(".details__kicker")?.textContent).toBe("Brittisk actionthriller · 2025");
    expect(view.element.querySelector(".card__subtitle")?.textContent).toBe("50 min");
    const subtitles = [...view.element.querySelectorAll(".card__subtitle")].map((e) => e.textContent);
    expect(subtitles).toEqual(["50 min", "Episode 2 · 50 min"]);
  });

  it("show page opens on the show, with the episodes one step down", async () => {
    const show = item({ id: "s1", kind: "show", title: "Torpeden", path: "/torpeden", video_id: null });
    const episodes = [item({ id: "e1", title: "Avsnitt 1" }), item({ id: "e2", title: "Avsnitt 2" })];
    const details = { item: show, seasons: [{ name: "Säsong 1", episodes }], kicker: null };
    const { api } = fakeApi({ "/api/catalog/details?path=%2Ftorpeden": details });
    const view = showView(context(api), show);
    view.onShow();
    await flush();
    const header = view.element.querySelector(".details")!;
    const panel = view.element.querySelector<HTMLElement>(".info")!;

    expect(header.classList.contains("is-focused")).toBe(true);
    expect(view.element.querySelector(".details__hint")?.textContent).toBe("EpisodesHold OK: more");
    expect(panel.hidden).toBe(true);

    view.onAction("down");
    expect(header.classList.contains("is-focused")).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain("Avsnitt 1");

    view.onAction("up");
    expect(header.classList.contains("is-focused")).toBe(true);
    expect(panel.hidden).toBe(true);
  });

  it("show page has no hint on touch screens, where the show is never focused", async () => {
    document.documentElement.classList.add("touch");
    try {
      const show = item({ id: "s1", kind: "show", title: "Torpeden", path: "/torpeden", video_id: null });
      const details = { item: show, seasons: [{ name: "Säsong 1", episodes: [item({ id: "e1" })] }], kicker: null };
      const { api } = fakeApi({ "/api/catalog/details?path=%2Ftorpeden": details });
      const view = showView(context(api), show);
      view.onShow();
      await flush();

      expect(view.element.querySelector(".details__hint")).toBeNull();
    } finally {
      document.documentElement.classList.remove("touch");
    }
  });

  it("show page without episodes has no hint", async () => {
    const show = item({ id: "s1", kind: "show", title: "Torpeden", path: "/torpeden", video_id: null });
    const { api } = fakeApi({ "/api/catalog/details?path=%2Ftorpeden": { item: show, seasons: [], kicker: null } });
    const view = showView(context(api), show);
    view.onShow();
    await flush();

    expect(view.element.querySelector(".details__hint")).toBeNull();
  });

  it("home lists what was watched after the menu, and updates it on coming back", async () => {
    const { api } = fakeApi({ "/api/catalog/start": rows() });
    const ctx = context(api);
    const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
    ctx.history.record(item(), [item({ id: "e2", video_id: "v2", title: "Avsnitt 2" })], 1500, 3000);
    view.onShow();
    await flush();
    const titles = () => [...view.element.querySelectorAll(".row__title")].map((e) => e.textContent);
    const progress = () => view.element.querySelector<HTMLElement>(".row:nth-child(2) .card__progress-fill");

    expect(titles()).toEqual(["Recently watched", "Populärt", "Nytt"]);
    expect(progress()?.style.width).toBe("50%");
    view.onAction("down");
    view.onAction("enter");
    expect(ctx.opened.map((i) => i.id)).toEqual(["e1"]);

    ctx.history.record(item(), [item({ id: "e2", video_id: "v2", title: "Avsnitt 2" })], 2990, 3000);
    view.onShow();
    const recent = view.element.querySelector(".row:nth-child(2) .card");
    expect(recent?.querySelector(".card__title")?.textContent).toBe("Avsnitt 2");
    expect(recent?.classList.contains("is-focused")).toBe(true);
    const popular = view.element.querySelectorAll(".row")[2].querySelector(".card");
    expect(popular?.querySelector(".card__seen")?.textContent).toBe("✓ Seen");
  });

  it("home keeps focus on the same card when the recent row first appears above it", async () => {
    const { api } = fakeApi({ "/api/catalog/start": rows() });
    const ctx = context(api);
    const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
    view.onShow();
    await flush();
    view.onAction("down");
    view.onAction("down");
    expect(view.element.querySelector(".card.is-focused .card__title")?.textContent).toBe("Bron");

    ctx.history.record(item(), [], 1500, 3000);
    view.onShow();
    const focused = view.element.querySelector(".card.is-focused");
    expect(focused?.closest(".row")?.querySelector(".row__title")?.textContent).toBe("Nytt");
  });

  it("show page continues the show on OK, and enters the episodes at the one to watch", async () => {
    const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
    const episodes = [1, 2, 3].map((n) => item({ id: `e${n}`, video_id: `v${n}`, title: `Avsnitt ${n}`, episode: n }));
    const details = { item: show, seasons: [{ name: "Säsong 1", episodes }], kicker: null };
    const { api } = fakeApi({ "/api/catalog/details?path=%2Fbron": details });
    const ctx = context(api);
    ctx.history.record(episodes[1], [episodes[2]], 600, 3000);
    const view = showView(ctx, show);
    view.onShow();
    await flush();

    expect(view.element.querySelector(".details__hint")?.textContent).toBe("Continue Avsnitt 2EpisodesHold OK: more");
    view.onAction("enter");
    expect(ctx.opened.map((i) => i.id)).toEqual(["e2"]);

    view.onAction("down");
    expect(view.element.querySelector(".card.is-focused .card__title")?.textContent).toBe("Avsnitt 2");
  });

  it("home asks the pages of shows waiting for an episode whether one has come out", async () => {
    const ep2 = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2, show_path: "/bron" });
    const ep3 = item({ id: "e3", video_id: "v3", title: "Avsnitt 3", episode: 3, show_path: "/bron" });
    const details = { item: item({ kind: "show", id: "s1", video_id: null }), seasons: [{ name: "Säsong 1", episodes: [ep2, ep3] }] };
    const { api, calls } = fakeApi({ "/api/catalog/start": rows(), "/api/catalog/details?path=%2Fbron": details });
    const ctx = context(api);
    ctx.history.record(ep2, [], 2990, 3000);
    const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
    view.onShow();
    await flush();

    expect(calls).toContain("GET /api/catalog/details?path=%2Fbron");
    const recent = view.element.querySelectorAll(".row")[1];
    expect(recent.querySelector(".card__title")?.textContent).toBe("Avsnitt 3");
  });

  it("show page continues into the next season", async () => {
    const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
    const s1 = [1, 2].map((n) => item({ id: `a${n}`, video_id: `va${n}`, title: `S1 Avsnitt ${n}`, episode: n }));
    const s2 = [1, 2].map((n) => item({ id: `b${n}`, video_id: `vb${n}`, title: `S2 Avsnitt ${n}`, episode: n }));
    const details = { item: show, seasons: [{ name: "Säsong 1", episodes: s1 }, { name: "Säsong 2", episodes: s2 }] };
    const { api } = fakeApi({ "/api/catalog/details?path=%2Fbron": details });
    const ctx = context(api);
    ctx.history.record(s1[1], [], 2990, 3000);
    const view = showView(ctx, show);
    view.onShow();
    await flush();

    expect(view.element.querySelector(".details__hint")?.textContent).toBe("Next: S2 Avsnitt 1EpisodesHold OK: more");
    view.onAction("down");
    expect(view.element.querySelector(".card.is-focused .card__title")?.textContent).toBe("S2 Avsnitt 1");
  });

  it("show page offers the next episode once one is finished", async () => {
    const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
    const episodes = [1, 2].map((n) => item({ id: `e${n}`, video_id: `v${n}`, title: `Avsnitt ${n}`, episode: n }));
    const { api } = fakeApi({ "/api/catalog/details?path=%2Fbron": { item: show, seasons: [{ name: "S1", episodes }], kicker: null } });
    const ctx = context(api);
    const view = showView(ctx, show);
    view.onShow();
    await flush();
    expect(view.element.querySelector(".details__hint")?.textContent).toBe("EpisodesHold OK: more");
    view.onAction("enter");
    expect(ctx.opened).toEqual([]);

    view.onAction("up");
    ctx.history.record(episodes[0], [episodes[1]], 2990, 3000);
    view.onShow();
    expect(view.element.querySelector(".details__hint")?.textContent).toBe("Next: Avsnitt 2EpisodesHold OK: more");
  });

  describe("holding OK on a card", () => {
    const labels = (view: BrowseView) => [...view.element.querySelectorAll(".action-menu .menu__item")].map((e) => e.textContent);
    const pick = async (view: BrowseView, label: string) => {
      const index = labels(view).indexOf(label);
      expect(index).toBeGreaterThanOrEqual(0);
      for (let i = 0; i < index; i++) view.onAction("down");
      view.onAction("enter");
      await flush();
    };
    const home = async (start = rows()) => {
      const { api } = fakeApi({ "/api/catalog/start": start });
      const ctx = context(api);
      const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
      view.onShow();
      await flush();
      return { ctx, view };
    };
    const rowTitles = (view: BrowseView) => [...view.element.querySelectorAll(".row__title")].map((e) => e.textContent);

    it("saves a movie for later, in its own row on the start page", async () => {
      const { ctx, view } = await home();
      view.onAction("down");
      view.onAction("right");
      expect(view.wantsHold()).toBe(true);
      view.onAction("menu");
      expect(labels(view)).toEqual(["Mark as seen", "Add to Watch later"]);
      expect(view.element.querySelectorAll(".action-menu .menu__item .menu__icon").length).toBe(2);
      await pick(view, "Add to Watch later");

      expect(view.element.querySelector(".action-menu")?.hasAttribute("hidden")).toBe(true);
      expect(rowTitles(view)).toEqual(["Watch later", "Populärt", "Nytt"]);
      expect(ctx.toasts).toEqual(["Added to Watch later"]);
    });

    it("marks an episode as seen, and goes from it to its show", async () => {
      const episode = item({ show_path: "/bron" });
      const { ctx, view } = await home([{ name: "Populärt", items: [episode] }]);
      view.onAction("down");
      view.onAction("menu");
      expect(labels(view)).toEqual(["Play", "Mark as seen", "Go to show"]);
      expect(view.element.querySelectorAll(".action-menu .menu__divider").length).toBe(2);
      await pick(view, "Mark as seen");
      expect(view.element.querySelector(".card.is-focused .card__seen")).not.toBeNull();

      view.onAction("menu");
      expect(labels(view)[1]).toBe("Mark as not seen");
      await pick(view, "Go to show");
      expect(ctx.opened.map((i) => [i.kind, i.path, i.title])).toEqual([["show", "/bron", "Bron"]]);
    });

    it("resumes a partly watched video, or plays it from the beginning", async () => {
      const { api } = fakeApi({ "/api/catalog/start": [{ name: "Populärt", items: [item()] }] });
      const ctx = context(api);
      const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
      ctx.history.record(item(), [], 1200, 3000);
      view.onShow();
      await flush();
      view.onAction("down");
      view.onAction("down");
      view.onAction("menu");
      expect(labels(view).slice(0, 2)).toEqual(["Resume from 20:00", "Play from the beginning"]);
      await pick(view, "Play from the beginning");
      view.onAction("menu");
      await pick(view, "Resume from 20:00");
      expect(ctx.opened.map((i) => i.title)).toEqual(["Avsnitt 1 (from start)", "Avsnitt 1"]);
    });

    it("takes something off Recently watched", async () => {
      const { api } = fakeApi({ "/api/catalog/start": rows() });
      const ctx = context(api);
      ctx.history.record(item({ id: "m2", video_id: "vm2", kind: "movie", show_title: null }), [], 1000, 6000);
      const view = homeView(ctx, { search: vi.fn(), categories: vi.fn(), settings: vi.fn() });
      view.onShow();
      await flush();
      view.onAction("down");
      view.onAction("menu");
      await pick(view, "Remove from Recently watched");
      expect(rowTitles(view)).toEqual(["Populärt", "Nytt"]);
    });

    it("on a show's header, saves the show for later and marks all its episodes", async () => {
      const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
      const episodes = [1, 2].map((n) => item({ id: `e${n}`, video_id: `v${n}`, title: `Avsnitt ${n}`, episode: n }));
      const details = { item: { ...show, image_url: "https://img/show" }, seasons: [{ name: "S1", episodes }], kicker: null };
      const { api } = fakeApi({ "/api/catalog/details?path=%2Fbron": details });
      const ctx = context(api);
      const view = showView(ctx, { ...show, image_url: null });
      view.onShow();
      await flush();

      view.onAction("menu");
      expect(labels(view)).toEqual(["Mark all episodes as seen", "Mark all episodes as not seen", "Add to Watch later"]);
      await pick(view, "Add to Watch later");
      expect(ctx.history.later().map((i) => i.image_url)).toEqual(["https://img/show"]);

      view.onAction("menu");
      await pick(view, "Mark all episodes as seen");
      expect(view.element.querySelectorAll(".card__seen").length).toBe(2);
      view.onAction("down");
      view.onAction("menu");
      expect(labels(view)).toEqual(["Play", "Mark as not seen"]);
    });

    it("offers nothing on a show's header until its page has loaded", async () => {
      const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
      let answer: (value: unknown) => void = () => undefined;
      const pending = new Promise((resolve) => (answer = resolve));
      const { api } = fakeApi({});
      vi.spyOn(api, "details").mockReturnValue(pending as ReturnType<typeof api.details>);
      const view = showView(context(api), show);
      view.onShow();
      await flush();
      expect(view.wantsHold()).toBe(false);
      answer({ item: show, seasons: [], kicker: null });
      await flush();
      expect(view.wantsHold()).toBe(true);
    });

    it("leaves episodes that haven't aired unmarked when marking a whole show", async () => {
      const show = item({ id: "s1", kind: "show", title: "Bron", path: "/bron", video_id: null });
      const upcoming = item({ id: "e2", video_id: "v2", episode: 2, available_from: "2099-01-01T00:00:00Z" });
      const details = { item: show, seasons: [{ name: "S1", episodes: [item(), upcoming] }], kicker: null };
      const { api } = fakeApi({ "/api/catalog/details?path=%2Fbron": details });
      const ctx = context(api);
      const view = showView(ctx, show);
      view.onShow();
      await flush();
      view.onAction("menu");
      await pick(view, "Mark all episodes as seen");
      expect(ctx.history.progress(item())?.finished).toBe(true);
      expect(ctx.history.progress(upcoming)).toBeNull();
    });

    it("opens on a long press on touch screens, and the press doesn't open the card", async () => {
      vi.useFakeTimers();
      try {
        const opened = vi.fn();
        const held = vi.fn();
        const browser = new RowsBrowser(opened, null, { onHold: held });
        browser.setRows([{ cards: [{ title: "A" }, { title: "B" }] }]);
        const card = browser.element.querySelectorAll(".card")[1];
        card.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        card.dispatchEvent(new Event("touchstart", { bubbles: true }));
        vi.advanceTimersByTime(600);
        card.dispatchEvent(new Event("touchend", { bubbles: true }));
        card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(held).toHaveBeenCalledWith(0, 1);
        expect(opened).not.toHaveBeenCalled();
        expect(browser.position).toEqual({ row: 0, col: 1 });

        card.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        card.dispatchEvent(new Event("touchstart", { bubbles: true }));
        vi.advanceTimersByTime(100);
        card.dispatchEvent(new Event("touchend", { bubbles: true }));
        card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(held).toHaveBeenCalledTimes(1);
        expect(opened).toHaveBeenCalledWith(0, 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("closes on Back without leaving the screen", async () => {
      const { view } = await home();
      view.onAction("down");
      view.onAction("menu");
      expect(view.onAction("back")).toBe(true);
      expect(view.element.querySelector(".action-menu")?.hasAttribute("hidden")).toBe(true);
      expect(view.wantsHold()).toBe(true);
    });
  });

  it("categories open a category page", async () => {
    const { api } = fakeApi({
      "/api/catalog/categories": [{ id: "serier", name: "Serier", image_url: null }],
      "/api/catalog/categories/serier": rows(),
    });
    const ctx = context(api);
    ctx.router.push(categoriesView(ctx));
    await flush();
    ctx.router.handle("enter");
    await flush();

    expect(ctx.router.depth).toBe(2);
    expect(ctx.router.top?.element.textContent).toContain("Populärt");
  });
});

describe("SearchView", () => {
  it("searches after typing and moves into results", async () => {
    const { api, calls } = fakeApi({ "/api/catalog/search?q=bron": [item(), item({ id: "e2", title: "Avsnitt 2" })] });
    const ctx = context(api);
    const view = new SearchView(ctx, 0);
    document.body.append(view.element);
    view.onShow();

    view.input.value = "bron";
    view.input.dispatchEvent(new Event("input"));
    await flush();
    expect(calls).toEqual(["GET /api/catalog/search?q=bron"]);

    view.onAction("down");
    view.onAction("right");
    view.onAction("enter");
    expect(ctx.opened.map((i) => i.id)).toEqual(["e2"]);

    view.onShow();
    expect(view.input.classList.contains("is-focused")).toBe(false);
    expect(document.activeElement).not.toBe(view.input);
    view.onAction("up");
    expect(view.input.classList.contains("is-focused")).toBe(true);
    view.element.remove();
  });

  it("moves to the first result on Enter instead of searching again", async () => {
    const { api, calls } = fakeApi({ "/api/catalog/search?q=bron": [item(), item({ id: "e2", title: "Avsnitt 2" })] });
    const ctx = context(api);
    const view = new SearchView(ctx, 0);
    document.body.append(view.element);
    view.onShow();
    view.input.value = "bron";
    view.input.dispatchEvent(new Event("input"));
    await flush();

    view.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await flush();

    expect(calls).toEqual(["GET /api/catalog/search?q=bron"]);
    expect(view.input.classList.contains("is-focused")).toBe(false);
    view.onAction("enter");
    expect(ctx.opened.map((i) => i.id)).toEqual(["e1"]);
    view.element.remove();
  });

  it("ignores stale results and reports empty searches", async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    const { api } = fakeApi({
      "/api/catalog/search?q=a": () => new Promise((r) => (resolveFirst = r)),
      "/api/catalog/search?q=ab": [],
    });
    const view = new SearchView(context(api), 0);
    view.input.value = "a";
    const first = view.search();
    view.input.value = "ab";
    await view.search();
    resolveFirst([item()]);
    await first.catch(() => undefined);

    expect(view.element.textContent).toContain("Nothing found for “ab”");
  });
});

describe("SettingsView", () => {
  it("checks the server, then saves address and language", async () => {
    const config = { default_language: "en", languages: [{ code: "en", name: "English", native_name: "English" }, { code: "zh-Hans", name: "Chinese", native_name: "简体中文" }] };
    const { api } = fakeApi({ "/api/config": config });
    const ctx = context(api, { serverUrl: "" });
    const saved = vi.fn();
    const view = new SettingsView(ctx, saved, () => api);
    view.serverInput.value = "pi";
    view.onShow();
    view.serverInput.dispatchEvent(new Event("change"));
    await flush();

    view.onAction("down");
    view.onAction("right");
    view.onAction("right");
    view.onAction("enter");
    view.onAction("down");
    view.onAction("down");
    view.onAction("down");
    view.onAction("enter");
    await flush();

    expect(saved).toHaveBeenCalledOnce();
    expect(ctx.settings()).toMatchObject({ serverUrl: "http://pi:8000", language: "zh-Hans", look: "classic" });
  });

  it("keeps the menu language when the subtitle language changes", async () => {
    const config = { default_language: "en", languages: [{ code: "en", name: "English", native_name: "English" }, { code: "zh-Hans", name: "Chinese", native_name: "简体中文" }] };
    const { api } = fakeApi({ "/api/config": config });
    const ctx = context(api);
    const view = new SettingsView(ctx, vi.fn(), () => api);
    view.onShow();
    await flush();
    const selectedMenu = () =>
      [...view.element.querySelectorAll(".settings__languages")][1].querySelector(".is-selected")?.textContent;
    expect(selectedMenu()).toBe("English");

    view.onAction("down");
    view.onAction("right");
    view.onAction("right");
    view.onAction("enter");
    expect(selectedMenu()).toBe("English");
    for (let i = 0; i < 4; i++) view.onAction("down");
    view.onAction("enter");
    await flush();

    expect(ctx.settings().language).toBe("zh-Hans");
    expect(ctx.settings().menuLanguage).toBe("en");
  });

  it("saves the menu language, which starts out in English", async () => {
    const config = { default_language: "en", languages: [{ code: "zh-Hans", name: "Chinese", native_name: "简体中文" }] };
    const { api } = fakeApi({ "/api/config": config });
    const ctx = context(api, { language: "zh-Hans" });
    const view = new SettingsView(ctx, vi.fn(), () => api);
    view.onShow();
    await flush();
    const menuChips = () => [...view.element.querySelectorAll(".settings__languages")][1].querySelectorAll(".chip");
    expect([...menuChips()].map((c) => c.textContent)).toEqual([
      "English",
      "Svenska",
      "简体中文",
      "Español",
      "Deutsch",
      "Français",
      "Polski",
      "Українська",
    ]);
    expect(menuChips()[0].classList.contains("is-selected")).toBe(true);

    view.onAction("down");
    view.onAction("down");
    view.onAction("right");
    view.onAction("enter");
    for (let i = 0; i < 4; i++) view.onAction("down");
    view.onAction("enter");
    await flush();

    expect(ctx.settings().menuLanguage).toBe("sv");
  });

  it("offers thumbnail styles only for looks that have them", async () => {
    const config = { default_language: "en", languages: [{ code: "en", name: "English", native_name: "English" }] };
    const { api } = fakeApi({ "/api/config": config });
    const ctx = context(api);
    const view = new SettingsView(ctx, vi.fn(), () => api);
    view.onShow();
    await flush();
    const thumbnailChips = () => [...view.element.querySelectorAll(".settings__languages")][3].children.length;
    expect(thumbnailChips()).toBe(0);

    view.onAction("down");
    view.onAction("down");
    view.onAction("down");
    view.onAction("right");
    view.onAction("enter");
    expect(thumbnailChips()).toBe(3);
    view.onAction("down");
    view.onAction("right");
    view.onAction("enter");
    view.onAction("down");
    view.onAction("enter");
    await flush();

    expect(ctx.settings()).toMatchObject({ look: "svtolk", thumbnails: "pixel" });
  });

  it("refuses to save when the server doesn't answer", async () => {
    const { api } = fakeApi({});
    const ctx = context(api, { serverUrl: "" });
    const saved = vi.fn();
    const view = new SettingsView(ctx, saved, () => api);
    view.serverInput.value = "10.0.0.5";
    await view.save();

    expect(saved).not.toHaveBeenCalled();
    expect(view.element.textContent).toContain("Cannot reach http://10.0.0.5:8000");
  });
});

describe("SearchView focus", () => {
  it("puts the text cursor in the field when opened and when coming back up from results", async () => {
    const { api } = fakeApi({ "/api/catalog/search?q=bron": [item()] });
    const view = new SearchView(context(api), 0);
    document.body.append(view.element);
    view.onShow();
    expect(document.activeElement).toBe(view.input);

    view.input.value = "bron";
    await view.search();
    view.onAction("down");
    expect(document.activeElement).not.toBe(view.input);
    view.onAction("up");
    expect(document.activeElement).toBe(view.input);
    view.element.remove();
  });
});
