from collections.abc import Sequence
from typing import Literal

import anthropic
from anthropic.types.beta import BetaOutputConfigParam, BetaUserMessageParam

from svtsubs.languages import Language
from svtsubs.translation import prompt
from svtsubs.translation.base import TranslationConfigError, TranslationError

FALLBACK_BETA = "server-side-fallback-2026-07-01"

Effort = Literal["low", "medium", "high", "xhigh", "max"]


class AnthropicTranslator:
    def __init__(
        self,
        client: anthropic.AsyncAnthropic,
        model: str,
        effort: Effort = "low",
        fallbacks: bool = True,
        prompt_for: prompt.PromptFor = prompt.system_prompt,
    ) -> None:
        self._client = client
        self._model = model
        # Haiku models reject server-side fallbacks; Haiku 4 also rejects effort.
        self._effort: Effort | None = (
            None if model.startswith("claude-haiku-4") else effort
        )
        self._fallbacks = fallbacks and not model.startswith("claude-haiku")
        self._prompt_for = prompt_for

    async def translate_batch(
        self,
        lines: Sequence[str],
        target: Language,
        context: Sequence[str],
        glossary: str = "",
    ) -> list[str]:
        output_config: BetaOutputConfigParam = {
            "format": {"type": "json_schema", "schema": prompt.RESPONSE_SCHEMA},
        }
        if self._effort is not None:
            output_config["effort"] = self._effort
        message: BetaUserMessageParam = {
            "role": "user",
            "content": prompt.user_message(lines, context, glossary),
        }
        try:
            response = await self._client.beta.messages.create(
                model=self._model,
                max_tokens=16000,
                system=self._prompt_for(target),
                messages=[message],
                output_config=output_config,
                betas=[FALLBACK_BETA] if self._fallbacks else anthropic.omit,
                fallbacks="default" if self._fallbacks else anthropic.omit,
            )
        except anthropic.AuthenticationError as e:
            raise TranslationConfigError(
                "Anthropic API key is missing or invalid"
            ) from e
        except anthropic.NotFoundError as e:
            raise TranslationConfigError(
                f"unknown Anthropic model {self._model}"
            ) from e
        except anthropic.PermissionDeniedError as e:
            raise TranslationConfigError(
                f"the Anthropic account can't use {self._model}: {e.message}"
            ) from e
        except anthropic.BadRequestError as e:
            if "credit" in e.message.lower() or "billing" in e.message.lower():
                raise TranslationConfigError(
                    f"the Anthropic account is out of credit: {e.message}"
                ) from e
            raise TranslationError(f"Anthropic API error 400: {e.message}") from e
        except anthropic.APIStatusError as e:
            raise TranslationError(
                f"Anthropic API error {e.status_code}: {e.message}"
            ) from e
        except anthropic.APIConnectionError as e:
            raise TranslationError(f"cannot reach the Anthropic API: {e}") from e
        if response.stop_reason == "refusal":
            raise TranslationError("the model declined to translate this batch")
        if response.stop_reason == "max_tokens":
            raise TranslationError("translation was cut off; use a smaller batch size")
        text = "".join(block.text for block in response.content if block.type == "text")
        return prompt.parse_response(text, len(lines))
