"""A per-series glossary, so recurring names and words translate the same way in
every batch and every episode."""

import asyncio
import json
import logging
import re
from collections.abc import Sequence
from pathlib import Path

from svtsubs.languages import Language
from svtsubs.translation.base import (
    TranslationConfigError,
    TranslationError,
    Translator,
)

log = logging.getLogger(__name__)

MAX_LINES = 200


def series_key(title: str) -> str:
    """A file-name-safe key for a series title, e.g. "julkalendern-den-ofrivillige-tomten"."""
    key = re.sub(r"[^\w]+", "-", title.strip().lower()).strip("-")
    return key[:80]


class GlossaryService:
    """Keeps one glossary per series and language, and extends it with each new episode.

    `writer` is a translator built with the glossary prompt: it gets one line
    describing the episode and answers with the updated glossary.
    """

    def __init__(self, writer: Translator, cache_dir: Path) -> None:
        self._writer = writer
        self._cache_dir = cache_dir
        self._locks: dict[tuple[str, str], asyncio.Lock] = {}

    def _path(self, key: str, language: Language) -> Path:
        return self._cache_dir / language.code / f"{key}.txt"

    def get(self, title: str, language: Language) -> str:
        key = series_key(title)
        if not key:
            return ""
        try:
            return self._path(key, language).read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    async def for_episode(
        self,
        title: str,
        language: Language,
        subtitles: Sequence[str],
        episode_id: str = "",
    ) -> str:
        """The series' glossary extended with this episode's terms, or the glossary so
        far if the update fails. Episodes of one series wait for each other."""
        key = series_key(title)
        if not key:
            return ""
        lock = self._locks.setdefault((key, language.code), asyncio.Lock())
        async with lock:
            existing = self.get(title, language)
            seen = self._episodes(key, language)
            if episode_id and episode_id in seen:
                return existing
            request = json.dumps(
                {
                    "series": title,
                    "glossary": existing,
                    "subtitles": "\n".join(subtitles),
                },
                ensure_ascii=False,
            )
            try:
                [answer] = await self._writer.translate_batch([request], language, [])
            except TranslationConfigError:
                raise
            except (TranslationError, ValueError) as e:
                log.warning(
                    "glossary for %s (%s) not updated: %s", title, language.code, e
                )
                return existing
            glossary = _clean(answer, title)
            if not glossary:
                return existing
            path = self._path(key, language)
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(glossary + "\n", encoding="utf-8")
                if episode_id:
                    self._episodes_path(key, language).write_text(
                        json.dumps(sorted(seen | {episode_id})), encoding="utf-8"
                    )
            except OSError as e:
                log.warning("cannot save glossary for %s: %s", title, e)
            return glossary

    def _episodes_path(self, key: str, language: Language) -> Path:
        return self._cache_dir / language.code / f"{key}.episodes.json"

    def _episodes(self, key: str, language: Language) -> set[str]:
        """Episodes already added, so a rerun doesn't pay for or reword the glossary."""
        try:
            ids = json.loads(
                self._episodes_path(key, language).read_text(encoding="utf-8")
            )
        except (OSError, ValueError):
            return set()
        return {str(i) for i in ids} if isinstance(ids, list) else set()


def _clean(answer: str, title: str) -> str:
    lines = [line.strip() for line in answer.splitlines()]
    entries = [line for line in lines if "→" in line or "->" in line]
    if len(entries) > MAX_LINES:
        log.warning(
            "glossary for %s cut to %d of %d entries", title, MAX_LINES, len(entries)
        )
    return "\n".join(entries[:MAX_LINES])
