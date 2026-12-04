import { describe, expect, it } from "vitest";
import type { CatalogTranslations } from "../src/api/types";
import { CatalogTranslator } from "../src/catalog/translator";
import type { Timers } from "../src/subtitles/loader";
import { InfoPanel } from "../src/ui/infoPanel";
import { BrowseView } from "../src/views/browse";
import { context, fakeApi, flush, item } from "./helpers";

function manualTimers(): { timers: Timers; run: () => Promise<void> } {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    timers: {
      setTimeout: (fn) => {
        pending.set(++next, fn);
        return next;
      },
      clearTimeout: (handle) => void pending.delete(handle as number),
    },
    run: async () => {
      const due = [...pending.values()];
      pending.clear();
      due.forEach((fn) => fn());
      await flush();
    },
  };
}

/** A Pi that translates by upper-casing, `slow` texts only on the second ask. */
function fakePi(slow: string[] = [], same: string[] = []) {
  const asked: string[][] = [];
  const seen = new Set<string>();
  return {
    asked,
    translateCatalog: async (_language: string, texts: string[]): Promise<CatalogTranslations> => {
      asked.push(texts);
      const translations: Record<string, string> = {};
      let pending = 0;
      for (const text of texts) {
        if (slow.includes(text) && !seen.has(text)) pending += 1;
        else translations[text] = same.includes(text) ? text : text.toUpperCase();
        seen.add(text);
      }
      return { translations, pending, error: null };
    },
  };
}

describe("CatalogTranslator", () => {
  it("shows Swedish first, then swaps in translations as the Pi finishes them", async () => {
    const pi = fakePi(["Barn"]);
    const { timers, run } = manualTimers();
    const translator = new CatalogTranslator(() => pi, "en", timers);
    const heading = document.createElement("h2");
    const other = document.createElement("p");

    translator.bind(heading, "Barn");
    translator.bind(other, "Serier");
    expect([heading.textContent, other.textContent]).toEqual(["Barn", "Serier"]);

    await run();
    expect(pi.asked).toEqual([["Barn", "Serier"]]);
    expect([heading.textContent, other.textContent]).toEqual(["Barn", "SERIER"]);

    await run();
    expect(pi.asked[1]).toEqual(["Barn"]);
    expect(heading.textContent).toBe("BARN");

    const again = document.createElement("h2");
    translator.bind(again, "Serier");
    expect(again.textContent).toBe("SERIER");
    await run();
    expect(pi.asked).toHaveLength(2);
  });

  it("leaves text that comes back unchanged, such as names", async () => {
    const pi = fakePi([], ["Rapport"]);
    const { timers, run } = manualTimers();
    const translator = new CatalogTranslator(() => pi, "en", timers);
    const heard: string[] = [];

    translator.whenTranslated("Rapport", (text) => heard.push(text));
    await run();

    expect(heard).toEqual([]);
    expect(translator.get("Rapport")).toBeUndefined();
  });

  it("asks once more after the Pi's retry wait, then stops", async () => {
    const asked: string[][] = [];
    const pi = {
      translateCatalog: async (_l: string, texts: string[]) => {
        asked.push(texts);
        return { translations: {}, pending: 0, error: "no credit" };
      },
    };
    const { timers, run } = manualTimers();
    const translator = new CatalogTranslator(() => pi, "en", timers);

    translator.prefetch(["Sport"]);
    await run();
    expect(asked).toEqual([["Sport"]]);
    await run();
    await run();
    expect(asked).toEqual([["Sport"], ["Sport"]]);
    await run();
    await run();
    expect(asked).toHaveLength(2);
  });

  it("does nothing without a language", async () => {
    const pi = fakePi();
    const { timers, run } = manualTimers();
    const translator = new CatalogTranslator(() => pi, null, timers);
    const heading = document.createElement("h2");

    translator.bind(heading, "Barn");
    await run();

    expect(heading.textContent).toBe("Barn");
    expect(pi.asked).toEqual([]);
  });
});

describe("browsing with translations", () => {
  it("translates headings and descriptions, and describes the focused item", async () => {
    const { api } = fakeApi({
      "/api/catalog/translate": (init?: RequestInit) => {
        const { texts } = JSON.parse(String(init?.body)) as { texts: string[] };
        return { translations: Object.fromEntries(texts.map((t) => [t, `${t} (en)`])), pending: 0, error: null };
      },
    });
    const instant: Timers = { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: (h) => clearTimeout(h as number) };
    const catalog = new CatalogTranslator(() => api, "en", instant);
    const ctx = { ...context(api), catalog };
    const card = { title: "Bonusfamiljen", svtSubtitle: "Svensk dramakomedi", subtitle: "45 min" };
    const show = item({ kind: "show", title: "Bonusfamiljen", description: "Familjen försöker få vardagen att gå ihop.", episode: null, duration_s: 2700, drm: true });
    const view = new BrowseView(
      async () => [{ title: "Populärt", entries: [{ card, select: () => undefined, item: show }] }],
      { catalog: ctx.catalog },
    );
    view.onShow();
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flush();

    expect(view.element.querySelector(".row__title")?.textContent).toBe("Populärt (en)");
    expect(view.element.querySelector(".card__subtitle")?.textContent).toBe("Svensk dramakomedi (en) · 45 min");
    expect(view.element.querySelector(".card__title")?.textContent).toBe("Bonusfamiljen");
    const info = view.element.querySelector<HTMLElement>(".info")!;
    expect(info.hidden).toBe(false);
    expect(info.querySelector(".info__title")?.textContent).toBe("Bonusfamiljen");
    expect(info.querySelector(".info__translated")?.textContent).toBe("Bonusfamiljen (en)");
    expect(info.querySelector(".info__synopsis")?.textContent).toBe("Familjen försöker få vardagen att gå ihop. (en)");
    expect([...info.querySelectorAll(".info__chip:not([hidden])")].map((c) => c.textContent)).toEqual([
      "Series",
      "DRM · can't be played here",
      "45 min",
    ]);
  });
});

describe("InfoPanel", () => {
  it("shows Swedish with a Translating… chip until the translation lands", async () => {
    const pi = fakePi(["Ett långt referat."]);
    const { timers, run } = manualTimers();
    const catalog = new CatalogTranslator(() => pi, "en", timers);
    const panel = new InfoPanel(catalog);
    const translating = () => !panel.element.querySelector<HTMLElement>(".info__chip--translating")!.hidden;

    panel.show(item({ title: "Avsnitt 1", description: "Ett långt referat." }));
    expect(panel.element.querySelector(".info__synopsis")?.textContent).toBe("Ett långt referat.");
    expect(translating()).toBe(true);

    await run();
    expect(translating()).toBe(true);
    await run();
    expect(panel.element.querySelector(".info__synopsis")?.textContent).toBe("ETT LÅNGT REFERAT.");
    expect(panel.element.querySelector(".info__translated")?.textContent).toBe("AVSNITT 1");
    expect(translating()).toBe(false);

    panel.show(null);
    expect(panel.element.hidden).toBe(true);
  });

  it("keeps Translating… until both texts arrive, even after leaving and coming back", async () => {
    const pi = fakePi(["Titel", "Referat"]);
    const { timers, run } = manualTimers();
    const catalog = new CatalogTranslator(() => pi, "en", timers);
    const panel = new InfoPanel(catalog);
    const translating = () => !panel.element.querySelector<HTMLElement>(".info__chip--translating")!.hidden;
    const a = item({ title: "Titel", description: "Referat" });

    panel.show(a);
    panel.show(item({ id: "b", title: "Annat", description: "" }));
    panel.show(a);
    catalog.whenTranslated("Titel", () => undefined);
    expect(translating()).toBe(true);
    await run();
    await run();

    expect(panel.element.querySelector(".info__synopsis")?.textContent).toBe("REFERAT");
    expect(translating()).toBe(false);
  });

  it("moves the focused item's texts to the front of the next request", async () => {
    const pi = fakePi();
    const { timers, run } = manualTimers();
    const catalog = new CatalogTranslator(() => pi, "en", timers);

    catalog.prefetch(["Ett", "Två", "Tre"]);
    catalog.prioritize(["Tre"]);
    await run();

    expect(pi.asked[0]).toEqual(["Tre", "Ett", "Två"]);
  });
});

describe("InfoPanel chips", () => {
  const chips = (panel: InfoPanel) =>
    [...panel.element.querySelectorAll(".info__chip:not(.info__chip--translating)")].map((c) => c.textContent);

  it("says a show is a series, how many episodes it has and when the next arrives", () => {
    const panel = new InfoPanel(new CatalogTranslator(() => fakePi(), null));
    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setHours(2, 0, 0, 0);

    panel.show(item({ kind: "show", episode: null, duration_s: null, episode_count: 4, next_episode_at: tomorrow.toISOString() }));
    expect(chips(panel)).toEqual(["Series · 4 episodes", "New episode tomorrow 02:00"]);

    panel.show(item({ id: "x", kind: "show", episode: null, duration_s: null, episode_count: 1 }));
    expect(chips(panel)).toEqual(["Series · 1 episode"]);
  });
});

describe("BrowseView on a failed load", () => {
  it("retries when the message is tapped", async () => {
    let attempts = 0;
    const view = new BrowseView(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
      return [];
    });
    view.onShow();
    await flush();
    view.element.querySelector<HTMLElement>(".status")!.click();
    await flush();
    expect(attempts).toBe(2);
  });
});
