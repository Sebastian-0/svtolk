import { afterEach, describe, expect, it, vi } from "vitest";
import { applyLook, lookById, thumbnailsFor } from "../src/looks";
import { classic } from "../src/looks/classic";
import { setLocale, teletextClock } from "../src/i18n";
import { pageNumber, svtolk } from "../src/looks/svtolk";
import { iconFor } from "../src/looks/teletextIcons";
import { Router, type View } from "../src/ui/router";
import { context, fakeApi } from "./helpers";

const SRC = "https://www.svtstatic.se/image/custom/400/1/2";

afterEach(() => setLocale("en"));

describe("looks", () => {
  it("falls back to Classic for unknown ids", () => {
    expect(lookById("svtolk")).toBe(svtolk);
    expect(lookById("gone")).toBe(classic);
  });

  it("uses each look's own thumbnail style until one it offers is picked", () => {
    expect(thumbnailsFor(svtolk, {})).toBe("teletext");
    expect(thumbnailsFor(svtolk, { thumbnails: "original" })).toBe("original");
    expect(thumbnailsFor(classic, {})).toBe("original");
    expect(thumbnailsFor(classic, { thumbnails: "teletext" })).toBe("original");
  });

  it("scopes the stylesheet and marks blocky thumbnails", () => {
    const root = document.createElement("html");
    applyLook(svtolk, "teletext", root);
    expect([...root.classList]).toEqual(["look-svtolk", "thumbs-blocky"]);

    applyLook(svtolk, "original", root);
    expect(root.classList.contains("thumbs-blocky")).toBe(false);

    applyLook(classic, "teletext", root);
    expect([...root.classList]).toEqual(["look-classic"]);
  });

  it("Classic shows SVT's pictures untouched and draws no page bars", () => {
    const { api } = fakeApi({});
    expect(classic.image(SRC, context(api))).toBe(SRC);
    expect(classic.pageBar({ kind: "home", title: "Start" })).toBeNull();
  });

  it("SVTolk asks the Pi for blockified pictures unless set to original", () => {
    const { api } = fakeApi({});
    const url = svtolk.image(SRC, context(api, { thumbnails: "teletext" }, svtolk));
    expect(url).toBe(`http://pi:8000/api/thumbnail?style=teletext&src=${encodeURIComponent(SRC)}`);
    expect(svtolk.image(SRC, context(api, { thumbnails: "original" }, svtolk))).toBe(SRC);
    expect(svtolk.image(null, context(api, {}, svtolk))).toBeNull();
  });

  it("gives Text-TV page numbers that stay put for the same show", () => {
    expect(pageNumber({ kind: "home", title: "" })).toBe(100);
    expect(pageNumber({ kind: "player", title: "" })).toBe(888);
    const show = pageNumber({ kind: "show", title: "Bron", id: "abc123" });
    expect(show).toBe(pageNumber({ kind: "show", title: "Bron", id: "abc123" }));
    expect(show).toBeGreaterThanOrEqual(400);
    expect(show).toBeLessThan(800);
    const category = pageNumber({ kind: "category", title: "", id: "serier" });
    expect(category).toBeGreaterThanOrEqual(201);
    expect(category).toBeLessThan(300);
  });

  it("draws a page bar with number, title and a clock in the menu language", () => {
    const bar = svtolk.pageBar({ kind: "home", title: "Start" })!;
    expect(bar.querySelector(".pagebar__number")?.textContent).toBe("P100");
    expect(bar.textContent).toContain("Start");
    const date = new Date(2026, 11, 4, 9, 5, 7);
    expect(teletextClock(date)).toBe("Fri 04 Dec 09:05:07");
    setLocale("sv");
    expect(teletextClock(date)).toBe("Fre 04 dec 09:05:07");
    setLocale("zh-Hans");
    expect(teletextClock(date)).toBe("12月04日 周五 09:05:07");
    setLocale("en");
  });

  it("lets the router add a look's page bar once per screen", () => {
    const root = document.createElement("div");
    const router = new Router(root, () => undefined, (view) => {
      const bar = view.page ? svtolk.pageBar(view.page) : null;
      if (bar) view.element.prepend(bar);
    });
    const view: View = { element: document.createElement("div"), page: { kind: "search", title: "Search" }, onAction: () => false };
    router.push(view);
    expect(view.element.querySelectorAll(".pagebar").length).toBe(1);
    expect(view.element.textContent).toContain("P300");
  });

  it("draws teletext icons for categories in SVTolk only", () => {
    expect(classic.categoryIcon("serier")).toBeNull();
    const icon = svtolk.categoryIcon("serier");
    expect(icon?.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(icon!)).toContain('viewBox="0 0 16 9"');
    expect(iconFor("serier")).not.toBe(iconFor("filmer"));
    expect(iconFor("samiska-sami")).toBe(iconFor("finska-suomi"));
    expect(iconFor("something-new")).toBe(iconFor("another-new-one"));
    expect(iconFor("constructor")).toBe(iconFor("something-new"));
  });
});

describe("home header and start-up screen", () => {
  it("SVTolk shows the coloured logo and tagline; Classic a plain title", () => {
    const brand = svtolk.brand();
    expect([...brand.querySelectorAll("h1 span")].map((s) => s.textContent)).toEqual(["S", "V", "T", "olk"]);
    expect(brand.textContent).toContain("SVT Play, interpreted. Page 100.");
    expect(classic.brand().textContent).toBe("SVTolk");
  });

  afterEach(() => vi.useRealTimers());

  it("SVTolk's splash hunts for page 100 until it is removed", () => {
    vi.useFakeTimers();
    const splash = svtolk.splash();
    document.body.append(splash);
    const counter = splash.querySelector(".splash__counter")!;
    vi.advanceTimersByTime(90 * 3);
    expect(counter.textContent).toBe("P122");
    splash.remove();
    vi.advanceTimersByTime(90 * 3);
    expect(counter.textContent).toBe("P122");
    expect(classic.splash().querySelector(".splash__spinner")).not.toBeNull();
  });
});
