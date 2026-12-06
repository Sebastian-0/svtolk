import asyncio
import json
from collections.abc import AsyncIterator, Sequence
from pathlib import Path

import httpx
import pytest
import respx

from svtsubs.languages import Language, get_language
from svtsubs.subtitle_service import SubtitleService
from svtsubs.svt import SvtClient
from svtsubs.translation import TranslationError
from svtsubs.translation.base import TranslationConfigError
from svtsubs.translation.glossary import GlossaryService, series_key
from tests.fakes import FakeTranslator
from tests.test_subtitle_service import mock_video

EN = get_language("en")


class Writer:
    """Answers with the glossary it was given plus one entry per call."""

    def __init__(self, delay: float = 0.0, error: Exception | None = None) -> None:
        self.requests: list[dict[str, str]] = []
        self.delay = delay
        self.error = error

    async def translate_batch(
        self,
        lines: Sequence[str],
        target: Language,
        context: Sequence[str],
        glossary: str = "",
    ) -> list[str]:
        request = json.loads(lines[0])
        self.requests.append(request)
        await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        entry = f"term{len(self.requests)} → word{len(self.requests)}"
        return [
            "\n".join(
                filter(None, [request["glossary"], entry, "chatter without arrow"])
            )
        ]


@pytest.fixture
async def svt() -> AsyncIterator[SvtClient]:
    async with httpx.AsyncClient() as http:
        yield SvtClient(http)


def test_series_key_is_file_name_safe() -> None:
    assert series_key("Julkalendern: Den ofrivillige tomten") == (
        "julkalendern-den-ofrivillige-tomten"
    )
    assert series_key("../../etc") == "etc"
    assert series_key("  ") == ""


async def test_each_episode_extends_the_saved_glossary(tmp_path: Path) -> None:
    writer = Writer()
    glossaries = GlossaryService(writer, tmp_path)

    first = await glossaries.for_episode("Tomten", EN, ["Hej tomten"])
    second = await glossaries.for_episode("Tomten", EN, ["Hej igen"])

    assert first == "term1 → word1"
    assert second == "term1 → word1\nterm2 → word2"
    assert writer.requests[1]["glossary"] == "term1 → word1"
    assert writer.requests[0]["subtitles"] == "Hej tomten"
    assert GlossaryService(Writer(), tmp_path).get("Tomten", EN) == second
    assert glossaries.get("Tomten", get_language("zh-Hans")) == ""


async def test_episodes_of_one_series_wait_for_each_other(tmp_path: Path) -> None:
    writer = Writer(delay=0.01)
    glossaries = GlossaryService(writer, tmp_path)

    await asyncio.gather(
        glossaries.for_episode("Tomten", EN, ["ett"]),
        glossaries.for_episode("Tomten", EN, ["två"]),
    )

    assert [r["glossary"] for r in writer.requests] == ["", "term1 → word1"]


async def test_a_failed_update_keeps_the_glossary_so_far(tmp_path: Path) -> None:
    await GlossaryService(Writer(), tmp_path).for_episode("Tomten", EN, ["ett"])
    failing = GlossaryService(Writer(error=TranslationError("busy")), tmp_path)

    assert await failing.for_episode("Tomten", EN, ["två"]) == "term1 → word1"
    refused = GlossaryService(Writer(error=TranslationConfigError("no key")), tmp_path)
    with pytest.raises(TranslationConfigError):
        await refused.for_episode("Tomten", EN, ["tre"])


TITLE = "Monets näckrosor – evig skönhet"


def seed(tmp_path: Path, text: str) -> None:
    path = tmp_path / "glossaries" / "en" / f"{series_key(TITLE)}.txt"
    path.parent.mkdir(parents=True)
    path.write_text(text, encoding="utf-8")


@respx.mock
async def test_batches_use_the_series_glossary_and_the_episode_extends_it(
    svt: SvtClient, tmp_path: Path
) -> None:
    mock_video()
    seed(tmp_path, "tomte → Santa")
    translator = FakeTranslator()
    writer = Writer()
    glossaries = GlossaryService(writer, tmp_path / "glossaries")
    service = SubtitleService(
        svt, translator, tmp_path / "subtitles", batch_size=1, glossaries=glossaries
    )

    await service.translated("KPBAr3R", EN)
    await asyncio.sleep(0.01)

    assert all(g.startswith("tomte → Santa") for g in translator.glossaries)
    assert glossaries.get(TITLE, EN) == "tomte → Santa\nterm1 → word1"

    service.forget("KPBAr3R", EN)
    await service.translated("KPBAr3R", EN)
    await asyncio.sleep(0.01)
    assert len(writer.requests) == 1


@respx.mock
async def test_forgetting_leaves_a_running_translation_to_its_waiters(
    svt: SvtClient, tmp_path: Path
) -> None:
    mock_video()
    service = SubtitleService(svt, FakeTranslator(delay=0.02), tmp_path)

    waiting = asyncio.create_task(service.translated("KPBAr3R", EN))
    await asyncio.sleep(0.005)
    service.forget("KPBAr3R", EN)

    assert [c.text for c in await waiting] == ["[en] HEJ", "[en] HEJ DÅ"]
    assert service.cached("KPBAr3R", EN) is None
