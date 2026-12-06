import asyncio
from collections.abc import Sequence

from svtsubs.languages import Language
from svtsubs.translation import TranslationError


class FakeTranslator:
    """Upper-cases lines and tags them with the language; records every call."""

    def __init__(self, fail_times: int = 0, delay: float = 0.0) -> None:
        self.calls: list[tuple[list[str], str, list[str]]] = []
        self.glossaries: list[str] = []
        self.fail_times = fail_times
        self.delay = delay

    async def translate_batch(
        self,
        lines: Sequence[str],
        target: Language,
        context: Sequence[str],
        glossary: str = "",
    ) -> list[str]:
        self.calls.append((list(lines), target.code, list(context)))
        self.glossaries.append(glossary)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail_times > 0:
            self.fail_times -= 1
            raise TranslationError("fake failure")
        return [f"[{target.code}] {line.upper()}" for line in lines]
