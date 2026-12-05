from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

from svtsubs.translation.anthropic_backend import Effort


class Settings(BaseSettings):
    """Read from environment variables prefixed SVTSUBS_, e.g. SVTSUBS_DATA_DIR."""

    model_config = SettingsConfigDict(
        env_prefix="SVTSUBS_", env_file=".env", extra="ignore"
    )

    data_dir: Path = Path("data")
    """Subtitle cache."""
    tv_app_dir: Path | None = None
    """Built TV app to serve at /tv/ for testing in a browser."""
    default_language: str = "en"

    translator: Literal["anthropic", "openai"] = "anthropic"
    anthropic_model: str = "claude-opus-5-5"
    anthropic_effort: Effort = "low"
    openai_base_url: str = "https://openrouter.ai/api/v1"
    openai_api_key: str = ""
    openai_model: str = ""
    openai_reasoning_effort: Literal["", "none", "low", "medium", "high"] = ""
    """Sent as OpenRouter's `reasoning.effort`; empty leaves it to the model's default."""
    catalog_model: str = ""
    """Model for translating SVT's titles and descriptions. Empty means
    claude-haiku-5-5 with Anthropic, or openai_model with an OpenAI-compatible API."""

    batch_size: int = 40
    concurrency: int = 4
