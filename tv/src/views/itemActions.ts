import type { AppContext } from "../app";
import type { Item } from "../api/types";
import { canWatchLater } from "../history";
import { t } from "../i18n";
import { airsAt } from "../ui/card";
import type { MenuChoice } from "../ui/actionMenu";

export interface ActionPlace {
  /** On the item's own show page, so Go to show would go nowhere. */
  inShow?: boolean;
  /** In the Recently watched row, which it can be taken off. */
  inRecent?: boolean;
}

export function showOf(episode: Item): Item | null {
  if (!episode.show_path) return null;
  return {
    kind: "show",
    id: episode.show_path,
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

/** What the menu offers for a card's item: marking it seen, saving it for later, going to its show. */
export function itemActions(ctx: AppContext, item: Item, place: ActionPlace = {}): MenuChoice[] {
  const choices: MenuChoice[] = [];
  if (item.kind === "show") {
    choices.push(laterChoice(ctx, item));
    choices.push({ label: t("markAllSeen"), icon: "allSeen", run: () => markShow(ctx, item, true) });
    choices.push({ label: t("markAllUnseen"), icon: "unseen", run: () => markShow(ctx, item, false) });
  } else if (item.video_id) {
    const seen = ctx.history.progress(item)?.finished ?? false;
    choices.push({
      label: t(seen ? "markUnseen" : "markSeen"),
      icon: seen ? "unseen" : "seen",
      run: () => ctx.history.setSeen([item], !seen),
    });
    if (canWatchLater(item)) choices.push(laterChoice(ctx, item));
    const show = place.inShow ? null : showOf(item);
    if (item.kind === "episode" && show) choices.push({ label: t("goToShow"), icon: "show", run: () => ctx.openItem(show) });
  }
  if (place.inRecent) {
    choices.push({ label: t("removeFromRecent"), icon: "dismiss", run: () => ctx.history.forget(item) });
  }
  return choices;
}
