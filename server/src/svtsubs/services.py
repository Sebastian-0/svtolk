"""Builds the app's components from settings."""

import os
from dataclasses import dataclass

import anthropic
import httpx
import openai

from svtsubs.config import Settings
from svtsubs.downloads.downloader import SvtplayDl, VideoDownloader
from svtsubs.downloads.jobs import JobQueue
from svtsubs.subtitle_service import SubtitleService
from svtsubs.svt import SvtClient
from svtsubs.translation import Translator
from svtsubs.translation.anthropic_backend import AnthropicTranslator
from svtsubs.translation.openai_backend import OpenAICompatibleTranslator


class ConfigError(ValueError):
    pass


@dataclass
class Services:
    settings: Settings
    http: httpx.AsyncClient
    svt: SvtClient
    subtitles: SubtitleService
    jobs: JobQueue

    async def aclose(self) -> None:
        await self.http.aclose()


def build_translator(settings: Settings) -> Translator:
    if settings.translator == "openai":
        if not settings.openai_model:
            raise ConfigError(
                "set SVTSUBS_OPENAI_MODEL to use an OpenAI-compatible API"
            )
        client = openai.AsyncOpenAI(
            base_url=settings.openai_base_url, api_key=settings.openai_api_key or "none"
        )
        return OpenAICompatibleTranslator(client, settings.openai_model)
    if os.environ.get("ANTHROPIC_API_KEY", None) == "":
        raise ConfigError(
            "SVTSUBS_TRANSLATOR is anthropic but ANTHROPIC_API_KEY is empty. "
            "Set the key, or set SVTSUBS_TRANSLATOR=openai to use OpenRouter or similar."
        )
    return AnthropicTranslator(
        anthropic.AsyncAnthropic(),
        settings.anthropic_model,
        effort=settings.anthropic_effort,
    )


def build_services(
    settings: Settings,
    translator: Translator | None = None,
    downloader: VideoDownloader | None = None,
    http: httpx.AsyncClient | None = None,
) -> Services:
    http = http or httpx.AsyncClient(
        timeout=30, headers={"User-Agent": "svtsubs/0.1"}, follow_redirects=True
    )
    svt = SvtClient(http)
    subtitles = SubtitleService(
        svt,
        translator or build_translator(settings),
        settings.data_dir / "subtitles",
        batch_size=settings.batch_size,
        concurrency=settings.concurrency,
    )
    jobs = JobQueue(
        svt,
        subtitles,
        downloader or SvtplayDl(),
        settings.media_dir,
        settings.data_dir / "jobs.json",
    )
    return Services(settings, http, svt, subtitles, jobs)
