"""Any OpenAI-compatible chat API: OpenRouter, Ollama, vLLM and others."""

from collections.abc import Sequence

import openai

from svtsubs.languages import Language
from svtsubs.translation import prompt
from svtsubs.translation.base import TranslationConfigError, TranslationError


class OpenAICompatibleTranslator:
    def __init__(
        self,
        client: openai.AsyncOpenAI,
        model: str,
        prompt_for: prompt.PromptFor = prompt.system_prompt,
        reasoning_effort: str = "",
    ) -> None:
        self._client = client
        self._model = model
        self._prompt_for = prompt_for
        self._extra_body = (
            {"reasoning": {"effort": reasoning_effort}} if reasoning_effort else None
        )

    async def translate_batch(
        self,
        lines: Sequence[str],
        target: Language,
        context: Sequence[str],
        glossary: str = "",
    ) -> list[str]:
        try:
            response = await self._client.chat.completions.create(
                model=self._model,
                messages=[
                    {"role": "system", "content": self._prompt_for(target)},
                    {
                        "role": "user",
                        "content": prompt.user_message(lines, context, glossary),
                    },
                ],
                response_format={"type": "json_object"},
                extra_body=self._extra_body,
            )
        except openai.AuthenticationError as e:
            raise TranslationConfigError("API key is missing or invalid") from e
        except (openai.PermissionDeniedError, openai.NotFoundError) as e:
            raise TranslationConfigError(
                f"the API can't use model {self._model}: {e.message}"
            ) from e
        except openai.APIStatusError as e:
            if e.status_code == 402 or getattr(e, "code", None) == "insufficient_quota":
                raise TranslationConfigError(
                    f"the account has no credit left: {e.message}"
                ) from e
            raise TranslationError(f"API error {e.status_code}: {e.message}") from e
        except openai.APIConnectionError as e:
            raise TranslationError(f"cannot reach the translation API: {e}") from e
        if not response.choices:
            raise TranslationError("translation API returned no choices")
        choice = response.choices[0]
        if choice.finish_reason == "length":
            raise TranslationError("translation was cut off; use a smaller batch size")
        return prompt.parse_response(choice.message.content or "", len(lines))
