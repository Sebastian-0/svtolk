from collections.abc import Sequence
from typing import Protocol

from svtsubs.languages import Language


class TranslationError(RuntimeError):
    pass


class TranslationConfigError(TranslationError):
    """The key, model or account is wrong; retrying cannot help."""


class Translator(Protocol):
    """Translates one batch of subtitle lines from Swedish.

    Must return exactly one translation per input line, in order.
    """

    async def translate_batch(
        self,
        lines: Sequence[str],
        target: Language,
        context: Sequence[str],
        glossary: str = "",
    ) -> list[str]: ...
