import pytest

from svtsubs.config import Settings
from svtsubs.services import ConfigError, build_translator
from svtsubs.translation.openai_backend import OpenAICompatibleTranslator


def test_empty_anthropic_key_is_a_clear_config_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")

    with pytest.raises(ConfigError, match="ANTHROPIC_API_KEY is empty"):
        build_translator(Settings(translator="anthropic"))


def test_openai_compatible_needs_a_model() -> None:
    with pytest.raises(ConfigError, match="SVTSUBS_OPENAI_MODEL"):
        build_translator(Settings(translator="openai", openai_model=""))


def test_openai_compatible_ignores_anthropic_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")

    translator = build_translator(
        Settings(translator="openai", openai_model="m", openai_api_key="k")
    )

    assert isinstance(translator, OpenAICompatibleTranslator)
