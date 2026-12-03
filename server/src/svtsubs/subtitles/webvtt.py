import html
import re

from svtsubs.subtitles.model import Cue

_TIMING = re.compile(
    r"^\s*(?P<start>(?:\d+:)?\d{2}:\d{2}\.\d{3})\s+-->\s+(?P<end>(?:\d+:)?\d{2}:\d{2}\.\d{3})"
)
_TAG = re.compile(r"<[^>]*>")


class WebVttError(ValueError):
    pass


def parse_timestamp(value: str) -> int:
    parts = value.split(":")
    seconds, millis = parts[-1].split(".")
    hours = int(parts[0]) if len(parts) == 3 else 0
    minutes = int(parts[-2])
    return ((hours * 60 + minutes) * 60 + int(seconds)) * 1000 + int(millis)


def format_timestamp(ms: int, separator: str = ".") -> str:
    hours, rest = divmod(ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    seconds, millis = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}{separator}{millis:03d}"


def _clean(line: str) -> str:
    return html.unescape(_TAG.sub("", line)).strip()


def parse_webvtt(source: str) -> list[Cue]:
    """Parses WebVTT into plain-text cues, dropping styling, regions and notes."""
    text = source.lstrip("﻿").replace("\r\n", "\n").replace("\r", "\n")
    if not text.startswith("WEBVTT"):
        raise WebVttError("missing WEBVTT header")
    cues: list[Cue] = []
    for block in re.split(r"\n{2,}", text)[1:]:
        lines = block.split("\n")
        timing_index = next(
            (i for i, line in enumerate(lines) if _TIMING.match(line)), None
        )
        if timing_index is None:
            continue
        match = _TIMING.match(lines[timing_index])
        assert match is not None
        body = [_clean(line) for line in lines[timing_index + 1 :]]
        body_text = "\n".join(line for line in body if line)
        if not body_text:
            continue
        cues.append(
            Cue(
                start_ms=parse_timestamp(match["start"]),
                end_ms=parse_timestamp(match["end"]),
                text=body_text,
            )
        )
    cues.sort(key=lambda cue: cue.start_ms)
    return cues


def to_webvtt(cues: list[Cue]) -> str:
    blocks = ["WEBVTT"]
    for cue in cues:
        blocks.append(
            f"{format_timestamp(cue.start_ms)} --> {format_timestamp(cue.end_ms)}\n"
            f"{cue.text}"
        )
    return "\n\n".join(blocks) + "\n"
