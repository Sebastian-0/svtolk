import type { Look } from "./look";

export const classic: Look = {
  id: "classic",
  name: "Classic",
  appName: "SVT Play",
  className: "look-classic",
  thumbnailModes: [],
  image: (src) => src,
  pageBar: () => null,
  categoryIcon: () => null,
};
