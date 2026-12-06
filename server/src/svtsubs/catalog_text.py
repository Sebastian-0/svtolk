"""Translates SVT's catalogue text (titles, headings, descriptions) on demand.

Translations are cached per language in an append-only file, so each Swedish
string is translated once. Lookups return what is ready and queue the rest in
the background; callers ask again for the strings still pending.
"""

import asyncio
import json
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from svtsubs.languages import Language
from svtsubs.translation import Translator, TranslationError
from svtsubs.translation.base import TranslationConfigError

log = logging.getLogger(__name__)

MAX_TEXTS = 1000
MAX_TEXT_LENGTH = 2000
RETRY_AFTER_S = 300.0
BATCH_CHARS = 1500
# Kept small so the top of a newly opened screen comes back within seconds.
FIRST_BATCH_CHARS = 400

Clock = Callable[[], float]


@dataclass
class CatalogTranslations:
    translations: dict[str, str]
    pending: int
    """How many of the requested texts are still being translated."""
    error: str | None = None


@dataclass
class _LanguageState:
    done: dict[str, str]
    queued: list[str] = field(default_factory=list)
    small_next: bool = False
    in_flight: set[str] = field(default_factory=set)
    failed_at: dict[str, float] = field(default_factory=dict)
    worker: asyncio.Task[None] | None = None
    config_error: str | None = None
    config_error_at: float = 0.0


class CatalogTextService:
    def __init__(
        self,
        translator: Translator,
        cache_dir: Path,
        batch_size: int = 60,
        concurrency: int = 3,
        clock: Clock = time.monotonic,
        prompt_version: int = 1,
    ) -> None:
        self._translator = translator
        self._cache_dir = cache_dir
        self._batch_size = batch_size
        self._concurrency = concurrency
        self._clock = clock
        self._prompt_version = prompt_version
        self._languages: dict[str, _LanguageState] = {}

    def lookup(self, texts: list[str], target: Language) -> CatalogTranslations:
        """Returns the ready translations and queues the others. The texts asked
        for go first, in the given order, so what is on screen comes first."""
        state = self._state(target)
        if (
            state.config_error
            and self._clock() - state.config_error_at >= RETRY_AFTER_S
        ):
            state.config_error = None
        wanted = [t for t in dict.fromkeys(texts[:MAX_TEXTS]) if t.strip()]
        ready = {t: state.done[t] for t in wanted if t in state.done}
        now = self._clock()
        pending = 0
        new: list[str] = []
        for text in wanted:
            if text in ready or len(text) > MAX_TEXT_LENGTH:
                continue
            failed = state.failed_at.get(text)
            if state.config_error or (failed and now - failed < RETRY_AFTER_S):
                continue
            pending += 1
            if text not in state.in_flight:
                new.append(text)
        if new:
            # The latest request decides the order: it lists what is on screen first.
            asked = set(new)
            state.queued[:] = new + [t for t in state.queued if t not in asked]
            state.small_next = True
        if state.queued and (state.worker is None or state.worker.done()):
            state.worker = asyncio.create_task(self._work(state, target))
        return CatalogTranslations(ready, pending, state.config_error)

    async def wait_idle(self) -> None:
        """Waits until nothing is queued or being translated."""
        while True:
            workers = [s.worker for s in self._languages.values() if s.worker]
            if not any(w and not w.done() for w in workers):
                return
            await asyncio.gather(*(w for w in workers if w), return_exceptions=True)

    async def _work(self, state: _LanguageState, target: Language) -> None:
        running: set[asyncio.Task[None]] = set()
        while state.queued or running:
            while state.queued and len(running) < self._concurrency:
                batch = self._take(state)
                state.in_flight.update(batch)
                running.add(asyncio.create_task(self._translate(state, target, batch)))
            finished, running = await asyncio.wait(
                running, return_when=asyncio.FIRST_COMPLETED
            )
            for task in finished:
                task.result()

    def _take(self, state: _LanguageState) -> list[str]:
        """The next batch: up to batch_size texts, cut short by total length."""
        limit = FIRST_BATCH_CHARS if state.small_next else BATCH_CHARS
        state.small_next = False
        count, chars = 0, 0
        for text in state.queued[: self._batch_size]:
            if count and chars + len(text) > limit:
                break
            count += 1
            chars += len(text)
        batch = state.queued[:count]
        del state.queued[:count]
        return batch

    async def _translate(
        self, state: _LanguageState, target: Language, batch: list[str]
    ) -> None:
        try:
            translated = await self._translator.translate_batch(batch, target, [])
        except TranslationConfigError as e:
            log.warning("catalogue translation refused: %s", e)
            state.config_error = str(e)
            state.config_error_at = self._clock()
            state.queued.clear()
        except Exception as e:
            if isinstance(e, TranslationError):
                log.warning(
                    "catalogue translation failed for %d texts: %s", len(batch), e
                )
            else:
                log.exception("catalogue translation crashed")
            now = self._clock()
            state.failed_at.update((text, now) for text in batch)
        else:
            new = dict(zip(batch, translated, strict=True))
            state.done.update(new)
            for text in batch:
                state.failed_at.pop(text, None)
            try:
                self._append(target, new)
            except OSError as e:
                log.warning("cannot save catalogue translations: %s", e)
        finally:
            state.in_flight.difference_update(batch)

    def _state(self, target: Language) -> _LanguageState:
        state = self._languages.get(target.code)
        if state is None:
            state = _LanguageState(done=self._load(target))
            self._languages[target.code] = state
        return state

    def _path(self, target: Language) -> Path:
        return self._cache_dir / f"{target.code}.jsonl"

    def _load(self, target: Language) -> dict[str, str]:
        done: dict[str, str] = {}
        try:
            lines = self._path(target).read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return done
        except OSError as e:
            log.warning("cannot read catalogue translations: %s", e)
            return done
        for line in lines:
            try:
                entry = json.loads(line)
                source, text = str(entry["sv"]), str(entry["text"])
                # Left untranslated under an older prompt: ask again with this one.
                if text == source and int(entry.get("v", 1)) < self._prompt_version:
                    continue
                done[source] = text
            except (ValueError, KeyError, TypeError):
                continue
        return done

    def _append(self, target: Language, new: dict[str, str]) -> None:
        path = self._path(target)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as f:
            for source, text in new.items():
                entry = {"sv": source, "text": text, "v": self._prompt_version}
                f.write(json.dumps(entry, ensure_ascii=False))
                f.write("\n")
