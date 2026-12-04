import { describe, expect, it } from "vitest";
import type { CatalogTranslations } from "../src/api/types";
import { CatalogTranslator } from "../src/catalog/translator";
import type { Timers } from "../src/subtitles/loader";
import { BrowseView } from "../src/views/browse";
import { context, fakeApi, flush } from "./helpers";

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
  it("translates headings and descriptions, and captions the focused title", async () => {
    const { api } = fakeApi({
      "/api/catalog/translate": (init?: RequestInit) => {
        const { texts } = JSON.parse(String(init?.body)) as { texts: string[] };
        return { translations: Object.fromEntries(texts.map((t) => [t, `${t} (en)`])), pending: 0, error: null };
      },
    });
    const instant: Timers = { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: (h) => clearTimeout(h as number) };
    const catalog = new CatalogTranslator(() => api, "en", instant);
    const ctx = { ...context(api), catalog };
    const item = { title: "Bonusfamiljen", svtSubtitle: "Svensk dramakomedi", subtitle: "45 min" };
    const view = new BrowseView(
      async () => [{ title: "Populärt", entries: [{ card: item, select: () => undefined, caption: item.title }] }],
      { catalog: ctx.catalog },
    );
    view.onShow();
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flush();

    expect(view.element.querySelector(".row__title")?.textContent).toBe("Populärt (en)");
    expect(view.element.querySelector(".card__subtitle")?.textContent).toBe("Svensk dramakomedi (en) · 45 min");
    expect(view.element.querySelector(".card__title")?.textContent).toBe("Bonusfamiljen");
    const caption = view.element.querySelector<HTMLElement>(".caption")!;
    expect(caption.hidden).toBe(false);
    expect(caption.textContent).toBe("Bonusfamiljen (en)");
  });
});
