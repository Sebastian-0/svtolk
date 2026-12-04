import asyncio
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
import respx

from svtsubs.languages import get_language
from svtsubs.subtitle_service import (
    ErrorKind,
    NoSubtitlesError,
    SubtitleService,
    SubtitleState,
)
from svtsubs.svt import SvtClient
from svtsubs.translation import TranslationConfigError, TranslationError
from tests.conftest import load_json, load_text
from tests.fakes import FakeTranslator

EN = get_language("en")
VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHej\n\n00:00:03.000 --> 00:00:04.000\nHej då\n"


@pytest.fixture
async def svt() -> AsyncIterator[SvtClient]:
    async with httpx.AsyncClient() as http:
        yield SvtClient(http)


def mock_video(video_id: str = "KPBAr3R", vtt: str = VTT) -> respx.Route:
    data = load_json("video_KPBAr3R.json")
    data["svtId"] = video_id
    respx.get(f"https://api.svt.se/video/{video_id}").respond(json=data)
    return respx.get(url__regex=r".*/text/text-closed\.vtt").respond(text=vtt)


@respx.mock
async def test_translates_once_then_serves_cache(
    svt: SvtClient, tmp_path: Path
) -> None:
    vtt_route = mock_video()
    translator = FakeTranslator()
    service = SubtitleService(svt, translator, tmp_path)

    assert service.status("KPBAr3R", EN).state is SubtitleState.IDLE
    result = await service.translated("KPBAr3R", EN)

    assert [c.text for c in result] == ["[en] HEJ", "[en] HEJ DÅ"]
    status = service.status("KPBAr3R", EN)
    assert status.state is SubtitleState.DONE
    assert (status.total, status.translated) == (2, 2)

    fresh = SubtitleService(svt, FakeTranslator(), tmp_path)
    assert fresh.status("KPBAr3R", EN).state is SubtitleState.DONE
    await fresh.translated("KPBAr3R", get_language("de"))
    assert vtt_route.call_count == 1


@respx.mock
async def test_concurrent_starts_share_one_job(svt: SvtClient, tmp_path: Path) -> None:
    mock_video()
    translator = FakeTranslator(delay=0.01)
    service = SubtitleService(svt, translator, tmp_path)

    first = service.start("KPBAr3R", EN)
    service.start("KPBAr3R", EN)
    assert first.state is SubtitleState.TRANSLATING
    results = await asyncio.gather(
        service.translated("KPBAr3R", EN), service.translated("KPBAr3R", EN)
    )

    assert results[0] == results[1]
    assert len(translator.calls) == 1


@respx.mock
async def test_partial_progress_is_visible(svt: SvtClient, tmp_path: Path) -> None:
    mock_video(vtt=load_text("sample_closed.vtt"))
    service = SubtitleService(
        svt, FakeTranslator(delay=0.02), tmp_path, batch_size=50, concurrency=1
    )

    service.start("KPBAr3R", EN)
    while service.status("KPBAr3R", EN).translated == 0:
        await asyncio.sleep(0.005)
    partial = service.status("KPBAr3R", EN)

    assert partial.state is SubtitleState.TRANSLATING
    assert 0 < partial.translated < partial.total
    starts = [c.start_ms for c in partial.cues]
    assert starts == sorted(starts)
    await service.translated("KPBAr3R", EN)


@respx.mock
async def test_failure_is_reported_and_can_be_retried(
    svt: SvtClient, tmp_path: Path
) -> None:
    mock_video()
    service = SubtitleService(svt, FakeTranslator(fail_times=2), tmp_path)

    with pytest.raises(TranslationError):
        await service.translated("KPBAr3R", EN)
    failed = service.status("KPBAr3R", EN)
    assert failed.state is SubtitleState.FAILED and failed.error

    assert len(await service.translated("KPBAr3R", EN)) == 2


@respx.mock
async def test_video_without_subtitles_is_unavailable(
    svt: SvtClient, tmp_path: Path
) -> None:
    respx.get("https://api.svt.se/video/jR5mp6W").respond(
        json=load_json("video_jR5mp6W.json")
    )
    service = SubtitleService(svt, FakeTranslator(), tmp_path)

    with pytest.raises(NoSubtitlesError):
        await service.translated("jR5mp6W", EN)
    assert service.status("jR5mp6W", EN).state is SubtitleState.UNAVAILABLE


@respx.mock
async def test_failures_say_what_kind_they_are(svt: SvtClient, tmp_path: Path) -> None:
    mock_video()

    class BadKey:
        calls = 0

        async def translate_batch(
            self, lines: object, target: object, context: object, glossary: str = ""
        ) -> list[str]:
            BadKey.calls += 1
            raise TranslationConfigError("API key is missing or invalid")

    service = SubtitleService(svt, BadKey(), tmp_path)
    with pytest.raises(TranslationConfigError):
        await service.translated("KPBAr3R", EN)
    status = service.status("KPBAr3R", EN)
    assert status.error_kind is ErrorKind.CONFIG
    assert BadKey.calls == 1

    flaky = SubtitleService(svt, FakeTranslator(fail_times=5), tmp_path / "b")
    with pytest.raises(TranslationError):
        await flaky.translated("KPBAr3R", EN)
    assert flaky.status("KPBAr3R", EN).error_kind is ErrorKind.SERVICE


@pytest.mark.parametrize("bad", ["../etc", "a/b", "", "x" * 65])
def test_rejects_unsafe_video_ids(svt: SvtClient, tmp_path: Path, bad: str) -> None:
    service = SubtitleService(svt, FakeTranslator(), tmp_path)

    with pytest.raises(ValueError):
        service.status(bad, EN)


@respx.mock
async def test_unexpected_crash_is_reported_as_failed(
    svt: SvtClient, tmp_path: Path
) -> None:
    mock_video()

    class Exploding:
        async def translate_batch(
            self, lines: object, target: object, context: object, glossary: str = ""
        ) -> list[str]:
            raise RuntimeError("boom")

    service = SubtitleService(svt, Exploding(), tmp_path)
    with pytest.raises(RuntimeError):
        await service.translated("KPBAr3R", EN)

    status = service.status("KPBAr3R", EN)
    assert status.state is SubtitleState.FAILED
    assert status.error and "boom" in status.error


@respx.mock
async def test_retry_after_failure_keeps_translated_part(
    svt: SvtClient, tmp_path: Path
) -> None:
    mock_video(vtt=load_text("sample_closed.vtt"))

    class FailsLater:
        calls = 0

        async def translate_batch(
            self, lines: list[str], target: object, context: object, glossary: str = ""
        ) -> list[str]:
            FailsLater.calls += 1
            if FailsLater.calls == 2:
                raise TranslationConfigError("out of credit")
            return [f"ok {line}" for line in lines]

    service = SubtitleService(
        svt, FailsLater(), tmp_path, batch_size=200, concurrency=1
    )
    with pytest.raises(TranslationConfigError):
        await service.translated("KPBAr3R", EN)
    partial = service.status("KPBAr3R", EN)
    assert 0 < partial.translated < partial.total
    calls_before = FailsLater.calls

    service.start("KPBAr3R", EN)
    assert service.status("KPBAr3R", EN).translated == partial.translated
    result = await service.translated("KPBAr3R", EN)

    assert len(result) == partial.total
    assert FailsLater.calls == calls_before + 1
