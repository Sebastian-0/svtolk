"""Turns raw SVT API responses into this app's models. Pure functions, no I/O."""

import re
from datetime import UTC, datetime
from typing import Any

from svtsubs.svt.models import (
    Category,
    Details,
    Item,
    ItemKind,
    Row,
    Season,
    SubtitleTrack,
    VideoInfo,
)

IMAGE_URL = "https://www.svtstatic.se/image/custom/{width}/{id}/{changed}"
IMAGE_WIDTH = 400

_KINDS = {
    "TvSeries": ItemKind.SHOW,
    "TvShow": ItemKind.SHOW,
    "KidsTvShow": ItemKind.SHOW,
    "Episode": ItemKind.EPISODE,
    "Single": ItemKind.MOVIE,
    "Clip": ItemKind.CLIP,
    "Trailer": ItemKind.CLIP,
    "Variant": ItemKind.CLIP,
}
_POSITION = re.compile(r"(?i)säsong\s+(\d+)")
_STREAM_FORMATS = ("hls-cmaf-avc", "hls")

JSON = dict[str, Any]


def image_url(image: JSON | None, width: int = IMAGE_WIDTH) -> str | None:
    if not image or not image.get("id"):
        return None
    return IMAGE_URL.format(
        width=width, id=image["id"], changed=image.get("changed", 0)
    )


def parse_item(
    raw: JSON | None,
    season: int | None = None,
    now: datetime | None = None,
    include_upcoming: bool = False,
) -> Item | None:
    """Returns None for content this app cannot show, such as playlists or
    broadcasts that haven't aired yet."""
    if not raw:
        return None
    kind = _KINDS.get(raw.get("__typename", ""))
    if kind is None or (not include_upcoming and _not_yet_available(raw, now)):
        return None
    path = (raw.get("urls") or {}).get("svtplay") or ""
    if not path:
        return None
    show_title = (raw.get("parent") or {}).get("name")
    position = raw.get("positionInSeason") or ""
    if season is None and (match := _POSITION.search(position)):
        season = int(match.group(1))
    if kind is ItemKind.EPISODE:
        subtitle = " · ".join(part for part in (show_title, position) if part)
    else:
        subtitle = raw.get("shortDescription") or ""
    return Item(
        kind=kind,
        id=raw["svtId"],
        video_id=raw.get("videoSvtId") if kind is not ItemKind.SHOW else None,
        title=raw.get("name") or "",
        subtitle=subtitle,
        description=raw.get("longDescription") or raw.get("shortDescription") or "",
        image_url=image_url(raw.get("image")),
        drm=bool((raw.get("restrictions") or {}).get("drmCopyProtection")),
        path=path,
        duration_s=raw.get("duration"),
        season=season if kind is ItemKind.EPISODE else None,
        # News and other broadcasts have no season position, and their
        # numbers are SVT's internal counters, shared across editions.
        episode=raw.get("number") if kind is ItemKind.EPISODE and position else None,
        show_title=show_title,
    )


def _not_yet_available(raw: JSON, now: datetime | None) -> bool:
    valid_from = raw.get("validFrom")
    if not valid_from:
        return False
    try:
        starts = datetime.fromisoformat(valid_from)
    except ValueError:
        return False
    if starts.tzinfo is None:
        return False
    return starts > (now or datetime.now(UTC))


def _items(raw_items: list[JSON]) -> list[Item]:
    items = [parse_item(entry.get("item")) for entry in raw_items]
    return [item for item in items if item is not None]


def _rows(selections: list[JSON]) -> list[Row]:
    rows = [
        Row(name=s.get("name") or "", items=_items(s.get("items") or []))
        for s in selections
    ]
    return [row for row in rows if row.items]


def parse_start(data: JSON) -> list[Row]:
    return _rows(data["startForSvtPlay"]["selections"])


def parse_categories(data: JSON) -> list[Category]:
    return [
        Category(id=c["id"], name=c["heading"], image_url=image_url(c.get("image")))
        for c in data["mainCategories"]["categories"]
    ]


def parse_category_page(data: JSON) -> list[Row]:
    page = data.get("categoryPage")
    if not page:
        return []
    rows: list[Row] = []
    for tab in page.get("tabs") or []:
        rows.extend(_rows(tab.get("selections") or []))
    return rows


def parse_search(data: JSON) -> list[Item]:
    hits = ((data.get("searchPage") or {}).get("flat") or {}).get("hits") or []
    items = [parse_item((hit.get("teaser") or {}).get("item")) for hit in hits]
    return [item for item in items if item is not None]


KICKER_MAX = 40
_YEAR = re.compile(r"\b(19|20)\d\d\b")


def kicker(raw: JSON, now: datetime | None = None) -> str:
    """SVT's short type line, falling back to the main genre when it is a sentence, plus years."""
    kind = raw.get("shortDescription") or ""
    if not kind or len(kind) > KICKER_MAX:
        genres = [g for g in raw.get("genres") or [] if g]
        main = [g.get("name") for g in genres if g.get("type") == "Main"]
        kind = main[0] if main and main[0] else ""
    seasons = [s for s in raw.get("seasons") or [] if s]
    episodes = [e for s in seasons for e in s.get("episodes") or [] if e]
    episodes += [e for e in raw.get("episodes") or [] if e]
    dated = [raw] + [
        e
        for e in episodes
        if _KINDS.get(e.get("__typename", "")) is ItemKind.EPISODE
        and not _not_yet_available(e, now)
    ]
    years = sorted({y for y in (item.get("productionYear") for item in dated) if y})
    if not years or _YEAR.search(kind):
        span = ""
    elif years[0] == years[-1]:
        span = str(years[0])
    else:
        span = f"{years[0]}–{years[-1]}"
    return " · ".join(part for part in (kind, span) if part)


def parse_details(data: JSON, now: datetime | None = None) -> Details | None:
    page = data.get("detailsPageByPath")
    if not page:
        return None
    raw = page["item"]
    item = parse_item(raw, include_upcoming=True)
    if item is None:
        return None
    seasons: list[Season] = []
    if item.kind is ItemKind.SHOW:
        for raw_season in raw.get("seasons") or []:
            episodes = [
                parse_item(e, season=raw_season.get("number"), now=now)
                for e in raw_season.get("episodes") or []
            ]
            kept = [e for e in episodes if e is not None]
            if kept:
                seasons.append(Season(name=raw_season.get("name") or "", episodes=kept))
        if not seasons:
            loose = [
                e
                for e in (parse_item(e, now=now) for e in raw.get("episodes") or [])
                if e is not None
            ]
            if loose:
                seasons.append(Season(name="Avsnitt", episodes=loose))
    return Details(item=item, seasons=seasons, kicker=kicker(raw, now))


def parse_video(data: JSON) -> VideoInfo:
    rights = data.get("rights") or {}
    references = {
        ref.get("format"): ref.get("url") for ref in data.get("videoReferences") or []
    }
    stream_url = next(
        (references[f] for f in _STREAM_FORMATS if references.get(f)), None
    )
    return VideoInfo(
        video_id=data["svtId"],
        title=data.get("programTitle") or "",
        episode_title=data.get("episodeTitle") or "",
        drm=bool(rights.get("drmCopyProtection")),
        live=bool(data.get("live")),
        duration_s=int(data.get("contentDuration") or 0),
        stream_url=stream_url,
        subtitles=[
            SubtitleTrack(
                url=s["url"], kind=s.get("type") or "", language=s.get("language") or ""
            )
            for s in data.get("subtitleReferences") or []
            if s.get("format") == "webvtt" and s.get("url")
        ],
    )
