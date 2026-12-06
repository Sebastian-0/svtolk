import type { Item, Season } from "./api/types";

const NUMBERED_SEASON = /^Säsong (\d+)$/;

/** Numbered and listed first episode first, so the next one in the list is the next to watch. */
function inOrder(episodes: Item[]): boolean {
  return episodes.every((e, i) => e.episode !== null && (i === 0 || e.episode > (episodes[i - 1].episode ?? 0)));
}

function seasonNumber(season: Season): number | null {
  const match = NUMBERED_SEASON.exec(season.name.trim());
  return match ? Number(match[1]) : null;
}

/** The numbered seasons right after `number`, up to a gap or one out of order, which can't be followed. */
function seasonsAfter(seasons: Season[], number: number): Item[] {
  const byNumber = new Map(seasons.map((s) => [seasonNumber(s), s]));
  const episodes: Item[] = [];
  for (let n = number + 1; ; n++) {
    const season = byNumber.get(n);
    if (!season || !inOrder(season.episodes)) return episodes;
    episodes.push(...season.episodes);
  }
}

function nextIn(seasons: Season[], season: Season, item: Item): Item[] {
  if (!inOrder(season.episodes)) return [];
  const rest = season.episodes.slice(season.episodes.findIndex((e) => e.id === item.id) + 1);
  const number = seasonNumber(season);
  return number === null ? rest : [...rest, ...seasonsAfter(seasons, number)];
}

/**
 * The episodes to watch after `item`: the rest of its season, then the seasons
 * after it. Only seasons SVT names "Säsong N" go on to each other, so specials
 * and extra material are never run into; SVT's own season numbers don't always
 * match the names.
 */
export function nextEpisodes(seasons: Season[], item: Item): Item[] {
  const listing = seasons.filter((s) => s.episodes.some((e) => e.id === item.id));
  for (const season of listing) {
    const next = nextIn(seasons, season, item);
    if (next.length) return next;
  }
  return [];
}
