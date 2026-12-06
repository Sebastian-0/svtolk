import { t } from "../i18n";
import { h } from "../ui/dom";
import type { Look } from "./look";

export const classic: Look = {
  id: "classic",
  name: "lookClassic",
  className: "look-classic",
  thumbnailModes: [],
  defaultThumbnails: "original",
  image: (src) => src,
  pageBar: () => null,
  categoryIcon: () => null,
  brand: () => h("h1", { class: "page-title", text: "SVTolk" }),
  splash: () =>
    h(
      "div",
      { class: "splash" },
      h("div", { class: "splash__name", text: "SVTolk" }),
      h("div", { class: "splash__spinner", attrs: { "aria-label": t("loading") } }),
    ),
};
