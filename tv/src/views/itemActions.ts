import type { AppContext } from "../app";
import type { Item } from "../api/types";
import { canWatchLater } from "../history";
import { t } from "../i18n";
import { airsAt } from "../ui/card";
import { formatClock } from "../ui/dom";
import type { MenuChoice } from "../ui/actionMenu";

export interface ActionPlace {
  /** On the item's own show page, so Go to show would go nowhere. */
  inShow?: boolean;
  /** In the Recently watched row, which it can be taken off. */
  inRecent?: boolean;
  /** What OK on the card does; offered first. Left out on a show's own page. */
  open?: (fromStart: boolean) => void;
}

export function showOf(episode: Item): Item | null {
  if (!episode.show_path) return null;
  return {
    kind: "show",
    id: episode.show_id ?? episode.show_path,
    video_id: null,
    title: episode.show_title ?? "",
    subtitle: "",
    description: "",
    image_url: null,
    drm: false,
    path: episode.show_path,
    duration_s: null,
    season: null,
    episode: null,
    show_title: null,
  };
}

function laterChoice(ctx: AppContext, item: Item): MenuChoice {
  const later = ctx.history.isLater(item);
  return {
    label: t(later ? "removeFromLater" : "addToLater"),
    icon: later ? "remove" : "add",
    run: () => {
      ctx.history.setLater(item, !later);
      ctx.toast(t(later ? "removedFromLater" : "addedToLater"));
    },
  };
}

async function markShow(ctx: AppContext, show: Item, seen: boolean): Promise<void> {
  try {
    const details = await ctx.api.details(show.path);
    const aired = details.seasons.flatMap((season) => season.episodes).filter((e) => !airsAt(e));
    ctx.history.setSeen(aired, seen);
    ctx.toast(t(seen ? "markedAllSeen" : "markedAllUnseen"));
  } catch (e) {
    ctx.toast(t("loadFailedShort", { error: e instanceof Error ? e.message : String(e) }), "error");
  }
}

/** Opening or playing it, as OK would; a partly watched video can also start over. */
function openChoices(ctx: AppContext, item: Item, open: (fromStart: boolean) => void): MenuChoice[] {
  if (item.drm || airsAt(item)) return [];
  if (item.kind === "show") return [{ label: t("open"), icon: "show", run: () => open(false) }];
  const resume = ctx.history.resumeAt(item);
  if (!resume) return [{ label: t("play"), icon: "play", run: () => open(false) }];
  return [
    { label: t("resumeFrom", { time: formatClock(resume) }), icon: "play", run: () => open(false) },
    { label: t("playFromStart"), icon: "fromStart", run: () => open(true) },
  ];
}

/**
 * What the menu offers for a card's item, in groups: opening it, marking it
 * seen, and the lists it is on or the show it belongs to.
 */
export function itemActions(ctx: AppContext, item: Item, place: ActionPlace = {}): MenuChoice[][] {
  const opening = place.open ? openChoices(ctx, item, place.open) : [];
  const marking: MenuChoice[] = [];
  const lists: MenuChoice[] = [];
  if (item.kind === "show") {
    marking.push({ label: t("markAllSeen"), icon: "allSeen", run: () => markShow(ctx, item, true) });
    marking.push({ label: t("markAllUnseen"), icon: "unseen", run: () => markShow(ctx, item, false) });
    lists.push(laterChoice(ctx, item));
  } else if (item.video_id) {
    const seen = ctx.history.progress(item)?.finished ?? false;
    marking.push({
      label: t(seen ? "markUnseen" : "markSeen"),
      icon: seen ? "unseen" : "seen",
      run: () => ctx.history.setSeen([item], !seen),
    });
    if (canWatchLater(item)) lists.push(laterChoice(ctx, item));
    const show = place.inShow ? null : showOf(item);
    if (item.kind === "episode" && show) lists.push({ label: t("goToShow"), icon: "show", run: () => ctx.openItem(show) });
  }
  if (place.inRecent) {
    lists.push({ label: t("removeFromRecent"), icon: "dismiss", run: () => ctx.history.forget(item) });
  }
  return [opening, marking, lists];
}
