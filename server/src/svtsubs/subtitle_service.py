"""Fetches SVT's Swedish subtitles, translates them once, and caches the result.

The TV app polls for progress while a show starts, so partial translations are
visible as they arrive.
"""

import asyncio
import json
import logging
import re
from enum import StrEnum
from pathlib import Path

from pydantic import BaseModel

from svtsubs.languages import Language
from svtsubs.subtitles import Cue, parse_webvtt
from svtsubs.svt import SvtClient, SvtError
from svtsubs.translation import (
    TranslationConfigError,
    TranslationError,
    Translator,
    translate_cues,
)
from svtsubs.translation.glossary import GlossaryService

log = logging.getLogger(__name__)

ORIGINAL = "sv"
"""Language code that asks for SVT's untranslated Swedish subtitles."""

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


class NoSubtitlesError(RuntimeError):
    pass


class SubtitleState(StrEnum):
    IDLE = "idle"
    TRANSLATING = "translating"
    DONE = "done"
    FAILED = "failed"
    UNAVAILABLE = "unavailable"


class ErrorKind(StrEnum):
    CONFIG = "config"
    """The API key, model or account credit; retrying won't help until it is fixed."""
    SERVICE = "service"
    """The translation service failed or timed out; a retry may work."""
    SOURCE = "source"
    """SVT's subtitles couldn't be fetched."""
    INTERNAL = "internal"


class CueOut(BaseModel):
    start_ms: int
    end_ms: int
    text: str


class SubtitleStatus(BaseModel):
    video_id: str
    language: str
    state: SubtitleState
    total: int
    translated: int
    error: str | None = None
    error_kind: ErrorKind | None = None
    cues: list[CueOut]
    """Translated so far, in time order. Complete when state is done."""


def validate_video_id(video_id: str) -> str:
    if not _VIDEO_ID.match(video_id):
        raise ValueError(f"invalid video id: {video_id!r}")
    return video_id


def _ignore_failure(task: "asyncio.Task[str]") -> None:
    if not task.cancelled() and task.exception() is not None:
        log.warning("glossary update failed: %s", task.exception())


def _consume_exception(task: "asyncio.Task[list[Cue]]") -> None:
    if not task.cancelled():
        task.exception()


class _Progress:
    def __init__(self) -> None:
        self.total = 0
        self.cues: dict[int, Cue] = {}
        self.error: str | None = None
        self.error_kind: ErrorKind | None = None
        self.unavailable = False
        self.glossary = ""


class SubtitleService:
    def __init__(
        self,
        svt: SvtClient,
        translator: Translator,
        cache_dir: Path,
        *,
        batch_size: int = 40,
        concurrency: int = 4,
        glossaries: GlossaryService | None = None,
    ) -> None:
        self._svt = svt
        self._glossaries = glossaries
        self._translator = translator
        self._cache_dir = cache_dir
        self._batch_size = batch_size
        self._concurrency = concurrency
        self._tasks: dict[tuple[str, str], asyncio.Task[list[Cue]]] = {}
        self._progress: dict[tuple[str, str], _Progress] = {}
        self._source_locks: dict[str, asyncio.Lock] = {}

    def _path(self, video_id: str, name: str) -> Path:
        return self._cache_dir / validate_video_id(video_id) / f"{name}.json"

    def _read(self, path: Path) -> list[Cue] | None:
        if not path.exists():
            return None
        return [Cue(*row) for row in json.loads(path.read_text(encoding="utf-8"))]

    def _write(self, path: Path, cues: list[Cue]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        rows = [[c.start_ms, c.end_ms, c.text] for c in cues]
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)

    async def source(self, video_id: str) -> list[Cue]:
        """SVT's Swedish subtitles. Raises NoSubtitlesError if there are none."""
        path = self._path(video_id, "sv")
        lock = self._source_locks.setdefault(video_id, asyncio.Lock())
        async with lock:
            cached = self._read(path)
            if cached is not None:
                return cached
            video = await self._svt.video(video_id)
            track = video.best_subtitle()
            if track is None:
                raise NoSubtitlesError(f"{video_id} has no Swedish subtitles")
            cues = parse_webvtt(await self._svt.fetch_text(track.url))
            if not cues:
                raise NoSubtitlesError(f"{video_id} has an empty subtitle file")
            self._write(path, cues)
            return cues

    async def original_status(self, video_id: str) -> SubtitleStatus:
        """SVT's own Swedish subtitles, shaped like a finished translation."""
        key = (validate_video_id(video_id), ORIGINAL)
        try:
            cues = await self.source(video_id)
        except NoSubtitlesError as e:
            return self._status(key, SubtitleState.UNAVAILABLE, 0, [], str(e))
        except (SvtError, ValueError) as e:
            return self._status(
                key, SubtitleState.FAILED, 0, [], str(e), ErrorKind.SOURCE
            )
        return self._status(key, SubtitleState.DONE, len(cues), cues)

    def cached(self, video_id: str, language: Language) -> list[Cue] | None:
        return self._read(self._path(video_id, language.code))

    def start(self, video_id: str, language: Language) -> SubtitleStatus:
        """Starts translating in the background unless it is done or running."""
        key = (validate_video_id(video_id), language.code)
        task = self._tasks.get(key)
        if self.cached(video_id, language) is None and (task is None or task.done()):
            previous = self._progress.get(key)
            self._progress[key] = _Progress()
            if previous is not None:
                self._progress[key].cues = dict(previous.cues)
                self._progress[key].glossary = previous.glossary
            task = asyncio.create_task(self._run(video_id, language))
            task.add_done_callback(_consume_exception)
            self._tasks[key] = task
        return self.status(video_id, language)

    def forget(self, video_id: str, language: Language) -> SubtitleStatus:
        """Drops a translation, finished or running, so the next start translates afresh."""
        key = (validate_video_id(video_id), language.code)
        # A running translation may have other waiters in translated(): it is left to
        # finish for them, and _run doesn't save it once it is forgotten.
        self._tasks.pop(key, None)
        self._progress.pop(key, None)
        self._path(video_id, language.code).unlink(missing_ok=True)
        return self.status(video_id, language)

    async def translated(self, video_id: str, language: Language) -> list[Cue]:
        """Waits for the finished translation, starting it if needed."""
        cached = self.cached(video_id, language)
        if cached is not None:
            return cached
        self.start(video_id, language)
        task = self._tasks[(video_id, language.code)]
        return await asyncio.shield(task)

    def status(self, video_id: str, language: Language) -> SubtitleStatus:
        key = (validate_video_id(video_id), language.code)
        cached = self.cached(video_id, language)
        if cached is not None:
            return self._status(key, SubtitleState.DONE, len(cached), cached)
        progress = self._progress.get(key)
        task = self._tasks.get(key)
        if progress is None or task is None:
            return self._status(key, SubtitleState.IDLE, 0, [])
        cues = [progress.cues[i] for i in sorted(progress.cues)]
        if task.done() and progress.error is None:
            crash = None if task.cancelled() else task.exception()
            progress.error = repr(crash) if crash else "translation stopped"
            progress.error_kind = ErrorKind.INTERNAL
        if progress.unavailable:
            state = SubtitleState.UNAVAILABLE
        elif progress.error is not None:
            state = SubtitleState.FAILED
        else:
            state = SubtitleState.TRANSLATING
        return self._status(
            key, state, progress.total, cues, progress.error, progress.error_kind
        )

    @staticmethod
    def _status(
        key: tuple[str, str],
        state: SubtitleState,
        total: int,
        cues: list[Cue],
        error: str | None = None,
        error_kind: ErrorKind | None = None,
    ) -> SubtitleStatus:
        return SubtitleStatus(
            video_id=key[0],
            language=key[1],
            state=state,
            total=total,
            translated=len(cues),
            error=error,
            error_kind=error_kind,
            cues=[
                CueOut(start_ms=c.start_ms, end_ms=c.end_ms, text=c.text) for c in cues
            ],
        )

    async def _start_glossary(
        self, video_id: str, language: Language, source: list[Cue], progress: _Progress
    ) -> "asyncio.Task[str] | None":
        """Starts extending the series' glossary with this episode. Until it is done,
        batches use the glossary so far, so the first subtitles aren't held up."""
        if self._glossaries is None:
            return None
        try:
            title = (await self._svt.video(video_id)).title
        except SvtError as e:
            log.warning("no series title for %s, so no glossary: %s", video_id, e)
            return None
        if not progress.cues:
            progress.glossary = self._glossaries.get(title, language)
        else:
            return None
        task = asyncio.create_task(
            self._glossaries.for_episode(
                title, language, [cue.text for cue in source], video_id
            )
        )
        task.add_done_callback(_ignore_failure)
        return task

    async def _run(self, video_id: str, language: Language) -> list[Cue]:
        key = (video_id, language.code)
        progress = self._progress[key]
        try:
            source = await self.source(video_id)
            progress.total = len(source)
            update = await self._start_glossary(video_id, language, source, progress)

            def glossary() -> str:
                if update is not None and update.done() and not update.cancelled():
                    if update.exception() is None:
                        progress.glossary = update.result()
                return progress.glossary

            async def on_batch(start: int, cues: list[Cue]) -> None:
                for offset, cue in enumerate(cues):
                    progress.cues[start + offset] = cue

            result = await translate_cues(
                self._translator,
                source,
                language,
                batch_size=self._batch_size,
                concurrency=self._concurrency,
                on_batch=on_batch,
                done=dict(progress.cues),
                glossary=glossary,
            )
            if self._tasks.get(key) is asyncio.current_task():
                self._write(self._path(video_id, language.code), result)
            return result
        except NoSubtitlesError as e:
            progress.unavailable = True
            progress.error = str(e)
            raise
        except (SvtError, TranslationError, ValueError) as e:
            log.warning("translating %s to %s failed: %s", video_id, language.code, e)
            progress.error = str(e)
            if isinstance(e, TranslationConfigError):
                progress.error_kind = ErrorKind.CONFIG
            elif isinstance(e, TranslationError):
                progress.error_kind = ErrorKind.SERVICE
            else:
                progress.error_kind = ErrorKind.SOURCE
            raise
