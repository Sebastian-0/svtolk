"""Where downloaded files go in the media folder that Plex scans."""

import re
from pathlib import Path

from svtsubs.languages import Language
from svtsubs.svt import Item, ItemKind

_UNSAFE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
VIDEO_EXTENSION = ".mkv"


def safe_name(value: str, fallback: str = "untitled") -> str:
    cleaned = _UNSAFE.sub(" ", value)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().strip(".")
    return cleaned[:120] or fallback


def media_base(root: Path, item: Item) -> Path:
    """The path for an item's files, without extension.

    Episodes go under tv/, everything else under movies/ (one folder each).
    """
    title = safe_name(item.title, item.id)
    if item.kind is ItemKind.EPISODE:
        show = safe_name(item.show_title or item.title)
        if item.season is not None and item.episode is not None:
            code = f"S{item.season:02d}E{item.episode:02d}"
            folder = root / "tv" / show / f"Season {item.season:02d}"
            return folder / f"{show} - {code} - {title}"
        return root / "tv" / show / f"{show} - {title} [{item.id}]"
    return root / "movies" / title / title


def video_path(base: Path) -> Path:
    return base.with_name(base.name + VIDEO_EXTENSION)


def subtitle_path(base: Path, language: Language | None) -> Path:
    """`language` None means SVT's original Swedish subtitles."""
    suffix = language.file_suffix if language else "sv"
    return base.with_name(f"{base.name}.{suffix}.srt")
