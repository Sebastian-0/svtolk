from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

from svtsubs.translation.anthropic_backend import Effort


class Settings(BaseSettings):
    """Read from environment variables prefixed SVTSUBS_, e.g. SVTSUBS_MEDIA_DIR."""

    model_config = SettingsConfigDict(
        env_prefix="SVTSUBS_", env_file=".env", extra="ignore"
    )

    data_dir: Path = Path("data")
    """Subtitle cache and the download queue."""
    media_dir: Path = Path("media")
    """Where downloads go; point Plex at this folder."""
    tv_app_dir: Path | None = None
    """Built TV app to serve at /tv/ for testing in a browser."""
    default_language: str = "en"

    translator: Literal["anthropic", "openai"] = "anthropic"
    anthropic_model: str = "claude-opus-5-5"
    anthropic_effort: Effort = "low"
    openai_base_url: str = "https://openrouter.ai/api/v1"
    openai_api_key: str = ""
    openai_model: str = ""

    batch_size: int = 40
    concurrency: int = 4
