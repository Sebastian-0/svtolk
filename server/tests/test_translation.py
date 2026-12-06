import json
from collections.abc import Sequence

import anthropic
from typing import Any

import httpx2
import openai
import pytest

from svtsubs.languages import Language, get_language
from svtsubs.subtitles import Cue
from svtsubs.translation import TranslationConfigError, TranslationError, translate_cues
from svtsubs.translation.pipeline import untranslated
from svtsubs.translation import prompt
from svtsubs.translation.anthropic_backend import FALLBACK_BETA, AnthropicTranslator
from svtsubs.translation.openai_backend import OpenAICompatibleTranslator
from svtsubs.config import Settings
from svtsubs.services import build_translator
from tests.fakes import FakeTranslator

EN = get_language("en")


def cues(n: int) -> list[Cue]:
    return [Cue(i * 1000, i * 1000 + 900, f"rad {i}") for i in range(n)]


async def test_pipeline_keeps_timing_and_order_with_context() -> None:
    translator = FakeTranslator()
    batches: list[int] = []

    async def on_batch(start: int, translated: list[Cue]) -> None:
        batches.append(start)

    result = await translate_cues(
        translator, cues(10), EN, batch_size=4, concurrency=2, on_batch=on_batch
    )

    assert [c.text for c in result] == [f"[en] RAD {i}" for i in range(10)]
    assert [(c.start_ms, c.end_ms) for c in result] == [
        (c.start_ms, c.end_ms) for c in cues(10)
    ]
    assert sorted(batches) == [0, 4, 8]
    assert translator.calls[0][2] == []
    assert translator.calls[1][2] == ["rad 1", "rad 2", "rad 3"]


async def test_pipeline_retries_then_succeeds() -> None:
    translator = FakeTranslator(fail_times=1)

    result = await translate_cues(translator, cues(3), EN, batch_size=10)

    assert len(result) == 3
    assert len(translator.calls) == 2


async def test_pipeline_gives_up_after_attempts() -> None:
    with pytest.raises(TranslationError):
        await translate_cues(FakeTranslator(fail_times=5), cues(3), EN, attempts=2)


async def test_pipeline_rejects_wrong_count_and_keeps_source_for_blank() -> None:
    class Short:
        async def translate_batch(
            self,
            lines: Sequence[str],
            target: object,
            context: Sequence[str],
            glossary: str = "",
        ) -> list[str]:
            return ["only one"]

    with pytest.raises(TranslationError, match="expected 2"):
        await translate_cues(Short(), cues(2), EN, attempts=1)

    class Blank:
        async def translate_batch(
            self,
            lines: Sequence[str],
            target: object,
            context: Sequence[str],
            glossary: str = "",
        ) -> list[str]:
            return ["  " for _ in lines]

    assert [c.text for c in await translate_cues(Blank(), cues(2), EN)] == [
        "rad 0",
        "rad 1",
    ]


async def test_pipeline_empty_input() -> None:
    assert await translate_cues(FakeTranslator(), [], EN) == []


def test_prompt_mentions_script_for_chinese() -> None:
    assert "Simplified" in prompt.system_prompt(get_language("zh-Hans"))


def test_user_message_numbers_lines() -> None:
    payload = json.loads(prompt.user_message(["a", "b"], ["ctx"]))

    assert payload == {
        "context": ["ctx"],
        "lines": [{"id": 1, "text": "a"}, {"id": 2, "text": "b"}],
    }


def test_parse_response_reorders_and_strips_fences() -> None:
    raw = '```json\n{"translations": [{"id": 2, "text": "B"}, {"id": 1, "text": "A"}]}\n```'

    assert prompt.parse_response(raw, 2) == ["A", "B"]


@pytest.mark.parametrize(
    "raw",
    ["not json", '{"nope": []}', '{"translations": [{"id": 1, "text": "A"}]}'],
)
def test_parse_response_rejects(raw: str) -> None:
    with pytest.raises(TranslationError):
        prompt.parse_response(raw, 2)


class Recorder:
    """An SDK HTTP transport that answers with canned responses and records requests."""

    def __init__(self, *responses: httpx2.Response) -> None:
        self.responses = list(responses)
        self.requests: list[httpx2.Request] = []

    def handler(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(request)
        return self.responses.pop(0)

    def client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(transport=httpx2.MockTransport(self.handler))

    def body(self, index: int = 0) -> Any:
        return json.loads(self.requests[index].content)


def anthropic_reply(text: str, stop_reason: str = "end_turn") -> httpx2.Response:
    return httpx2.Response(
        200,
        json={
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-opus-5-5",
            "content": [{"type": "text", "text": text}],
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "usage": {"input_tokens": 10, "output_tokens": 10},
        },
    )


def anthropic_error(status: int, kind: str) -> httpx2.Response:
    return httpx2.Response(
        status, json={"type": "error", "error": {"type": kind, "message": "x"}}
    )


def anthropic_translator(
    recorder: Recorder, model: str = "claude-opus-5-5"
) -> AnthropicTranslator:
    client = anthropic.AsyncAnthropic(
        api_key="test", max_retries=0, http_client=recorder.client()
    )
    return AnthropicTranslator(client, model, effort="low")


ONE = '{"translations": [{"id": 1, "text": "Hello"}]}'


async def test_anthropic_backend_sends_schema_effort_and_fallbacks() -> None:
    recorder = Recorder(anthropic_reply(ONE))

    assert await anthropic_translator(recorder).translate_batch(["Hej"], EN, []) == [
        "Hello"
    ]

    body = recorder.body()
    assert body["model"] == "claude-opus-5-5"
    assert body["output_config"]["effort"] == "low"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["fallbacks"] == "default"
    assert FALLBACK_BETA in recorder.requests[0].headers["anthropic-beta"]
    assert "English" in body["system"]


async def test_anthropic_backend_skips_fallbacks_for_haiku() -> None:
    recorder = Recorder(anthropic_reply(ONE))

    await anthropic_translator(recorder, "claude-haiku-5-5").translate_batch(
        ["Hej"], EN, []
    )

    assert "fallbacks" not in recorder.body()
    assert recorder.body()["output_config"]["effort"] == "low"


async def test_anthropic_backend_skips_effort_for_haiku_4() -> None:
    recorder = Recorder(anthropic_reply(ONE))

    await anthropic_translator(recorder, "claude-haiku-4-5").translate_batch(
        ["Hej"], EN, []
    )

    assert "effort" not in recorder.body()["output_config"]


async def test_catalogue_translator_uses_its_own_prompt_and_haiku(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    recorder = Recorder(anthropic_reply(ONE))
    settings = Settings(_env_file=None, translator="anthropic", catalog_model="")  # type: ignore[call-arg]
    translator = build_translator(settings, "catalogue")
    assert isinstance(translator, AnthropicTranslator)
    translator._client = anthropic.AsyncAnthropic(
        api_key="test", max_retries=0, http_client=recorder.client()
    )

    await translator.translate_batch(["Hej"], EN, [])

    body = recorder.body()
    assert body["model"] == "claude-haiku-5-5"
    assert "SVT Play" in body["system"] and "subtitles" not in body["system"]


@pytest.mark.parametrize(
    ("response", "message"),
    [
        (anthropic_error(401, "authentication_error"), "key"),
        (anthropic_error(403, "permission_error"), "can't use"),
        (anthropic_error(529, "overloaded_error"), "529"),
        (anthropic_reply("", stop_reason="refusal"), "declined"),
        (anthropic_reply("{", stop_reason="max_tokens"), "cut off"),
    ],
)
async def test_anthropic_backend_errors(
    response: httpx2.Response, message: str
) -> None:
    with pytest.raises(TranslationError, match=message):
        await anthropic_translator(Recorder(response)).translate_batch(["Hej"], EN, [])


def openai_reply(content: str, finish_reason: str = "stop") -> httpx2.Response:
    return httpx2.Response(
        200,
        json={
            "id": "c1",
            "object": "chat.completion",
            "created": 0,
            "model": "m",
            "choices": [
                {
                    "index": 0,
                    "finish_reason": finish_reason,
                    "message": {"role": "assistant", "content": content},
                }
            ],
        },
    )


def openai_translator(
    recorder: Recorder, reasoning_effort: str = ""
) -> OpenAICompatibleTranslator:
    client = openai.AsyncOpenAI(
        api_key="k",
        base_url="https://router.test/v1",
        max_retries=0,
        http_client=recorder.client(),
    )
    return OpenAICompatibleTranslator(
        client, "some/model", reasoning_effort=reasoning_effort
    )


async def test_openai_compatible_backend() -> None:
    recorder = Recorder(openai_reply('{"translations": [{"id": 1, "text": "你好"}]}'))

    result = await openai_translator(recorder).translate_batch(
        ["Hej"], get_language("zh-Hans"), []
    )

    assert result == ["你好"]
    request = recorder.requests[0]
    assert str(request.url) == "https://router.test/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer k"
    assert recorder.body()["model"] == "some/model"
    assert recorder.body()["response_format"] == {"type": "json_object"}
    assert "reasoning" not in recorder.body()


async def test_openai_compatible_backend_can_set_the_reasoning_effort() -> None:
    recorder = Recorder(openai_reply('{"translations": [{"id": 1, "text": "Hi"}]}'))

    await openai_translator(recorder, "low").translate_batch(["Hej"], EN, [])

    assert recorder.body()["reasoning"] == {"effort": "low"}


@pytest.mark.parametrize(
    ("response", "message"),
    [
        (openai_reply("{", finish_reason="length"), "cut off"),
        (httpx2.Response(401, json={"error": {"message": "no"}}), "key"),
        (httpx2.Response(502, json={"error": {"message": "down"}}), "502"),
    ],
)
async def test_openai_compatible_backend_errors(
    response: httpx2.Response, message: str
) -> None:
    with pytest.raises(TranslationError, match=message):
        await openai_translator(Recorder(response)).translate_batch(["Hej"], EN, [])


@pytest.mark.parametrize(
    "response",
    [
        httpx2.Response(
            400,
            json={
                "type": "error",
                "error": {
                    "type": "invalid_request_error",
                    "message": "Your credit balance is too low",
                },
            },
        ),
    ],
)
async def test_anthropic_out_of_credit_needs_fixing(response: httpx2.Response) -> None:
    with pytest.raises(TranslationConfigError, match="credit"):
        await anthropic_translator(Recorder(response)).translate_batch(["Hej"], EN, [])


@pytest.mark.parametrize(
    "response",
    [
        httpx2.Response(402, json={"error": {"message": "Insufficient credits"}}),
        httpx2.Response(
            429,
            json={
                "error": {
                    "message": "quota",
                    "code": "insufficient_quota",
                    "type": "insufficient_quota",
                }
            },
        ),
    ],
)
async def test_openai_out_of_credit_needs_fixing(response: httpx2.Response) -> None:
    with pytest.raises(TranslationConfigError, match="credit"):
        await openai_translator(Recorder(response)).translate_batch(["Hej"], EN, [])


async def test_pipeline_reuses_finished_batches() -> None:
    translator = FakeTranslator()
    done = {
        i: Cue(c.start_ms, c.end_ms, f"old {i}") for i, c in enumerate(cues(8)) if i < 4
    }

    result = await translate_cues(translator, cues(8), EN, batch_size=4, done=done)

    assert [c.text for c in result[:4]] == ["old 0", "old 1", "old 2", "old 3"]
    assert result[4].text == "[en] RAD 4"
    assert [call[0] for call in translator.calls] == [
        ["rad 4", "rad 5", "rad 6", "rad 7"]
    ]


async def test_a_batch_that_comes_back_in_swedish_is_asked_again() -> None:
    class EchoesFirst(FakeTranslator):
        async def translate_batch(
            self,
            lines: Sequence[str],
            target: Language,
            context: Sequence[str],
            glossary: str = "",
        ) -> list[str]:
            translated = await super().translate_batch(lines, target, context, glossary)
            return list(lines) if len(self.calls) == 1 else translated

    cues = [
        Cue(i * 1000, i * 1000 + 900, f"Det här är rad nummer {i}") for i in range(8)
    ]
    translator = EchoesFirst()

    result = await translate_cues(translator, cues, EN, batch_size=8)

    assert len(translator.calls) == 2
    assert result[0].text == "[en] DET HÄR ÄR RAD NUMMER 0"


def test_short_lines_and_names_may_stay_as_they_are() -> None:
    lines = ["Per!", "♪", "Ho ho!", "Vad ska tomten säga?"]
    assert untranslated(lines, ["Per!", "♪", "Ho ho!", "What will Santa say?"]) == 0
    assert untranslated(lines, lines) == 1
