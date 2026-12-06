"""Builds the app's components from settings."""

import os
from dataclasses import dataclass

import anthropic
import httpx
import openai

from svtsubs.catalog_text import CatalogTextService
from svtsubs.config import Settings
from svtsubs.profiles import ProfileStore
from svtsubs.subtitle_service import SubtitleService
from svtsubs.thumbnails import ThumbnailService
from svtsubs.svt import SvtClient
from svtsubs.translation import Translator, prompt
from svtsubs.translation.anthropic_backend import AnthropicTranslator
from svtsubs.translation.openai_backend import OpenAICompatibleTranslator

CATALOGUE_ANTHROPIC_MODEL = "claude-haiku-5-5"


class ConfigError(ValueError):
    pass


@dataclass
class Services:
    settings: Settings
    http: httpx.AsyncClient
    svt: SvtClient
    subtitles: SubtitleService
    thumbnails: ThumbnailService
    catalog_text: CatalogTextService
    profiles: ProfileStore

    async def aclose(self) -> None:
        await self.http.aclose()


def build_translator(settings: Settings, catalogue: bool = False) -> Translator:
    prompt_for = prompt.catalogue_prompt if catalogue else prompt.system_prompt
    if settings.translator == "openai":
        if not settings.openai_model:
            raise ConfigError(
                "set SVTSUBS_OPENAI_MODEL to use an OpenAI-compatible API"
            )
        client = openai.AsyncOpenAI(
            base_url=settings.openai_base_url, api_key=settings.openai_api_key or "none"
        )
        model = (catalogue and settings.catalog_model) or settings.openai_model
        return OpenAICompatibleTranslator(client, model, prompt_for=prompt_for)
    if os.environ.get("ANTHROPIC_API_KEY", None) == "":
        raise ConfigError(
            "SVTSUBS_TRANSLATOR is anthropic but ANTHROPIC_API_KEY is empty. "
            "Set the key, or set SVTSUBS_TRANSLATOR=openai to use OpenRouter or similar."
        )
    model = settings.anthropic_model
    if catalogue:
        model = settings.catalog_model or CATALOGUE_ANTHROPIC_MODEL
    return AnthropicTranslator(
        anthropic.AsyncAnthropic(),
        model,
        effort=settings.anthropic_effort,
        prompt_for=prompt_for,
    )


def build_services(
    settings: Settings,
    translator: Translator | None = None,
    catalogue_translator: Translator | None = None,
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
    thumbnails = ThumbnailService(svt, settings.data_dir / "thumbnails")
    catalog_text = CatalogTextService(
        catalogue_translator
        or translator
        or build_translator(settings, catalogue=True),
        settings.data_dir / "catalog",
        prompt_version=prompt.CATALOGUE_PROMPT_VERSION,
    )
    profiles = ProfileStore(settings.data_dir / "profiles")
    return Services(settings, http, svt, subtitles, thumbnails, catalog_text, profiles)
