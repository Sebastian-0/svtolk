from collections.abc import Sequence
from typing import Protocol

from svtsubs.languages import Language


class TranslationError(RuntimeError):
    pass


class Translator(Protocol):
    """Translates one batch of subtitle lines from Swedish.

    Must return exactly one translation per input line, in order.
    """

    async def translate_batch(
        self, lines: Sequence[str], target: Language, context: Sequence[str]
    ) -> list[str]: ...
