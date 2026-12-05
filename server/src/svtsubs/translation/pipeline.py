import asyncio
import logging
import re
from collections.abc import Awaitable, Callable

from svtsubs.languages import Language
from svtsubs.subtitles import Cue
from svtsubs.translation.base import (
    TranslationConfigError,
    TranslationError,
    Translator,
)

log = logging.getLogger(__name__)

BatchCallback = Callable[[int, list[Cue]], Awaitable[None]]
"""Called with the index of the batch's first cue and its translated cues."""

CONTEXT_LINES = 3


def untranslated(lines: list[str], texts: list[str]) -> int:
    """How many lines came back as the Swedish, ignoring short ones such as names."""
    return sum(
        1
        for line, text in zip(lines, texts)
        if text.strip() == line.strip() and len(re.findall(r"\w+", line)) >= 3
    )


async def translate_cues(
    translator: Translator,
    cues: list[Cue],
    target: Language,
    *,
    batch_size: int = 40,
    concurrency: int = 4,
    attempts: int = 2,
    on_batch: BatchCallback | None = None,
    done: dict[int, Cue] | None = None,
    glossary: str | Callable[[], str] = "",
) -> list[Cue]:
    """Translates cues in batches, earliest first, keeping every cue's timing.

    Batches run concurrently but start in order, so the beginning of a show is
    ready first. Batches whose cues are all in `done` (by index) are reused.
    """
    if batch_size < 1 or concurrency < 1 or attempts < 1:
        raise ValueError("batch_size, concurrency and attempts must be positive")
    done = done or {}
    result: list[Cue | None] = [done.get(i) for i in range(len(cues))]
    semaphore = asyncio.Semaphore(concurrency)

    async def run(start: int) -> None:
        batch = cues[start : start + batch_size]
        lines = [cue.text for cue in batch]
        context = [cue.text for cue in cues[max(0, start - CONTEXT_LINES) : start]]
        async with semaphore:
            for attempt in range(1, attempts + 1):
                try:
                    texts = await translator.translate_batch(
                        lines,
                        target,
                        context,
                        glossary() if callable(glossary) else glossary,
                    )
                    if len(texts) != len(lines):
                        raise TranslationError(
                            f"expected {len(lines)} translations, got {len(texts)}"
                        )
                    left = untranslated(lines, texts)
                    if left >= 3 and left * 4 > len(lines):
                        raise TranslationError(
                            f"{left} of {len(lines)} lines came back untranslated"
                        )
                    break
                except TranslationError as e:
                    if attempt == attempts or isinstance(e, TranslationConfigError):
                        raise
                    log.warning("batch at cue %d failed, retrying: %s", start, e)
        translated = [
            Cue(cue.start_ms, cue.end_ms, text.strip() or cue.text)
            for cue, text in zip(batch, texts)
        ]
        result[start : start + len(translated)] = translated
        if on_batch is not None:
            await on_batch(start, translated)

    pending = [
        start
        for start in range(0, len(cues), batch_size)
        if any(
            result[i] is None for i in range(start, min(start + batch_size, len(cues)))
        )
    ]
    tasks = [asyncio.create_task(run(start)) for start in pending]
    try:
        await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return [cue for cue in result if cue is not None]
