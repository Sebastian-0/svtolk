from pathlib import Path

from svtsubs.catalog_text import (
    BATCH_CHARS,
    FIRST_BATCH_CHARS,
    RETRY_AFTER_S,
    CatalogTextService,
)
from svtsubs.languages import get_language
from svtsubs.translation.base import TranslationConfigError
from tests.fakes import FakeTranslator

ZH = get_language("zh-Hans")


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


async def test_queues_missing_texts_then_serves_and_keeps_them(tmp_path: Path) -> None:
    translator = FakeTranslator()
    service = CatalogTextService(translator, tmp_path, batch_size=2)

    first = service.lookup(["Serier", "Filmer", "Serier", " ", "Barn"], ZH)
    assert first.translations == {}
    assert first.pending == 3
    await service.wait_idle()

    ready = service.lookup(["Serier", "Barn"], ZH)
    assert ready.translations == {
        "Serier": "[zh-Hans] SERIER",
        "Barn": "[zh-Hans] BARN",
    }
    assert ready.pending == 0
    assert [call[0] for call in translator.calls] == [["Serier", "Filmer"], ["Barn"]]

    restarted = CatalogTextService(FakeTranslator(), tmp_path)
    assert restarted.lookup(["Filmer"], ZH).translations == {
        "Filmer": "[zh-Hans] FILMER"
    }


async def test_does_not_queue_a_text_twice_while_it_is_translating(
    tmp_path: Path,
) -> None:
    translator = FakeTranslator(delay=0.05)
    service = CatalogTextService(translator, tmp_path)

    service.lookup(["Rapport"], ZH)
    assert service.lookup(["Rapport"], ZH).pending == 1
    await service.wait_idle()

    assert len(translator.calls) == 1


async def test_waits_before_retrying_failed_texts(tmp_path: Path) -> None:
    clock = Clock()
    translator = FakeTranslator(fail_times=1)
    service = CatalogTextService(translator, tmp_path, clock=clock)

    service.lookup(["Nyheter"], ZH)
    await service.wait_idle()
    assert service.lookup(["Nyheter"], ZH).pending == 0

    clock.now += RETRY_AFTER_S + 1
    assert service.lookup(["Nyheter"], ZH).pending == 1
    await service.wait_idle()
    assert service.lookup(["Nyheter"], ZH).translations == {
        "Nyheter": "[zh-Hans] NYHETER"
    }


async def test_reports_a_refused_translator_and_stops_asking(tmp_path: Path) -> None:
    class Refusing(FakeTranslator):
        async def translate_batch(self, *args: object, **kwargs: object) -> list[str]:
            self.calls.append(([], "", []))
            raise TranslationConfigError("no credit")

    clock = Clock()
    translator = Refusing()
    service = CatalogTextService(translator, tmp_path, clock=clock)
    service.lookup(["Sport"], ZH)
    await service.wait_idle()

    result = service.lookup(["Sport", "Kultur"], ZH)
    assert result.error == "no credit"
    assert result.pending == 0
    assert len(translator.calls) == 1

    clock.now += RETRY_AFTER_S + 1
    assert service.lookup(["Sport"], ZH).pending == 1
    await service.wait_idle()
    assert len(translator.calls) == 2


async def test_keeps_translating_when_the_cache_cannot_be_written(
    tmp_path: Path,
) -> None:
    blocked = tmp_path / "not-a-dir"
    blocked.write_text("")
    service = CatalogTextService(FakeTranslator(), blocked, batch_size=1)

    service.lookup(["Serier", "Filmer"], ZH)
    await service.wait_idle()

    assert service.lookup(["Serier", "Filmer"], ZH).translations == {
        "Serier": "[zh-Hans] SERIER",
        "Filmer": "[zh-Hans] FILMER",
    }


async def test_batches_start_small_and_are_capped_by_length(tmp_path: Path) -> None:
    translator = FakeTranslator()
    service = CatalogTextService(translator, tmp_path, concurrency=1)
    texts = [f"{i:03} " + "x" * 96 for i in range(30)]

    service.lookup(texts, ZH)
    await service.wait_idle()

    sizes = [sum(map(len, call[0])) for call in translator.calls]
    assert sizes[0] <= FIRST_BATCH_CHARS
    assert all(size <= BATCH_CHARS for size in sizes)
    assert [t for call in translator.calls for t in call[0]] == texts


async def test_a_newly_opened_screen_goes_ahead_of_older_ones(tmp_path: Path) -> None:
    translator = FakeTranslator(delay=0.01)
    service = CatalogTextService(translator, tmp_path, batch_size=1, concurrency=1)

    service.lookup(["Start 1", "Start 2", "Start 3"], ZH)
    service.lookup(["Show 1"], ZH)
    await service.wait_idle()

    order = [call[0][0] for call in translator.calls]
    assert order.index("Show 1") < order.index("Start 2")


async def test_the_latest_request_sets_the_order(tmp_path: Path) -> None:
    translator = FakeTranslator(delay=0.01)
    service = CatalogTextService(translator, tmp_path, batch_size=1, concurrency=1)

    service.lookup(["A", "B", "C", "D"], ZH)
    service.lookup(["D", "B"], ZH)
    await service.wait_idle()

    order = [call[0][0] for call in translator.calls]
    assert order[:2] == ["D", "B"]


async def test_retries_texts_an_older_prompt_left_untranslated(tmp_path: Path) -> None:
    (tmp_path / "zh-Hans.jsonl").write_text(
        '{"sv": "Din hjärna", "text": "Din hjärna"}\n'
        '{"sv": "Rapport", "text": "Rapport", "v": 2}\n'
        '{"sv": "Serier", "text": "Series"}\n',
        encoding="utf-8",
    )
    service = CatalogTextService(FakeTranslator(), tmp_path, prompt_version=2)

    result = service.lookup(["Din hjärna", "Rapport", "Serier"], ZH)

    assert result.translations == {"Rapport": "Rapport", "Serier": "Series"}
    assert result.pending == 1
    await service.wait_idle()
    assert service.lookup(["Din hjärna"], ZH).translations == {
        "Din hjärna": "[zh-Hans] DIN HJÄRNA"
    }
