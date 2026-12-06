export type KeyIcon = "upDown" | "down" | "play" | "leftRight" | "rewindForward" | "none";

const SHAPES: Record<KeyIcon, { width: number; points: string[] }> = {
  upDown: { width: 20, points: ["1,9 5,3 9,9", "11,3 19,3 15,9"] },
  down: { width: 10, points: ["1,3 9,3 5,9"] },
  play: { width: 10, points: ["2,1 2,11 9,6"] },
  leftRight: { width: 20, points: ["9,1 9,11 3,6", "11,1 11,11 17,6"] },
  rewindForward: {
    width: 34,
    points: ["7,1 7,11 1,6", "13,1 13,11 7,6", "21,1 21,11 27,6", "27,1 27,11 33,6"],
  },
  none: { width: 12, points: [] },
};

/** Drawn rather than typed so the arrows sit centred whatever font the TV falls back to. */
export function keyIcon(kind: KeyIcon): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const { width, points } = SHAPES[kind];
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} 12`);
  svg.setAttribute("class", "osd__icon");
  svg.setAttribute("aria-hidden", "true");
  for (const shape of points) {
    const polygon = document.createElementNS(ns, "polygon");
    polygon.setAttribute("points", shape);
    polygon.setAttribute("fill", "currentColor");
    svg.append(polygon);
  }
  return svg;
}
