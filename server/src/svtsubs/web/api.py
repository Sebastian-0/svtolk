"""HTTP API used by the TV app."""

import logging
from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from svtsubs.languages import LANGUAGES, get_language
from svtsubs.profiles import ProfileConflict, ProfileState, StateTooLarge
from svtsubs.services import Services
from svtsubs.subtitle_service import ORIGINAL, SubtitleState, SubtitleStatus
from svtsubs.subtitles import Cue, to_webvtt
from svtsubs.svt import Category, Details, Item, Row, path_from_url
from svtsubs.thumbnails import ThumbnailStyle

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api")


def services(request: Request) -> Services:
    value: Services = request.app.state.services
    return value


class LanguageOut(BaseModel):
    code: str
    name: str
    native_name: str


class ConfigOut(BaseModel):
    default_language: str
    languages: list[LanguageOut]


class Playback(BaseModel):
    video_id: str
    title: str
    episode_title: str
    stream_url: str | None
    drm: bool
    live: bool
    has_subtitles: bool
    duration_s: int


class ProfileSave(BaseModel):
    base: int
    """The revision the state was based on; a save from an older one is refused."""
    state: dict[str, Any]


class TranslateIn(BaseModel):
    language: str
    texts: list[str]


class TranslateOut(BaseModel):
    translations: dict[str, str]
    pending: int
    """How many of the texts are still being translated; ask again for those."""
    error: str | None


@router.get("/config")
async def config(request: Request) -> ConfigOut:
    return ConfigOut(
        default_language=services(request).settings.default_language,
        languages=[
            LanguageOut(code=lang.code, name=lang.name, native_name=lang.native_name)
            for lang in LANGUAGES.values()
        ],
    )


@router.get("/catalog/start")
async def start(request: Request) -> list[Row]:
    return await services(request).svt.start()


@router.get("/catalog/categories")
async def categories(request: Request) -> list[Category]:
    return await services(request).svt.categories()


@router.get("/catalog/categories/{category_id}")
async def category(request: Request, category_id: str) -> list[Row]:
    return await services(request).svt.category(category_id)


@router.get("/catalog/search")
async def search(request: Request, q: str = "") -> list[Item]:
    return await services(request).svt.search(q)


@router.get("/catalog/details")
async def details(request: Request, path: str) -> Details:
    return await services(request).svt.details(path_from_url(path))


@router.post("/catalog/translate")
async def translate_catalog(request: Request, body: TranslateIn) -> TranslateOut:
    """Translations of SVT's text that are ready; the rest are queued."""
    result = services(request).catalog_text.lookup(
        body.texts, get_language(body.language)
    )
    return TranslateOut(
        translations=result.translations, pending=result.pending, error=result.error
    )


@router.get("/playback/{video_id}")
async def playback(request: Request, video_id: str) -> Playback:
    video = await services(request).svt.video(video_id)
    return Playback(
        video_id=video.video_id,
        title=video.title,
        episode_title=video.episode_title,
        stream_url=video.stream_url,
        drm=video.drm,
        live=video.live,
        has_subtitles=video.best_subtitle() is not None,
        duration_s=video.duration_s,
    )


async def _subtitles(
    request: Request, video_id: str, language: str, start: bool
) -> SubtitleStatus:
    subtitles = services(request).subtitles
    if language == ORIGINAL:
        return await subtitles.original_status(video_id)
    if start:
        return subtitles.start(video_id, get_language(language))
    return subtitles.status(video_id, get_language(language))


@router.get("/subtitles/{video_id}/{language}.vtt")
async def subtitle_file(request: Request, video_id: str, language: str) -> Response:
    status = await _subtitles(request, video_id, language, start=False)
    if status.state is not SubtitleState.DONE:
        return Response(status_code=404, content=f"subtitles are {status.state}")
    cues = [Cue(c.start_ms, c.end_ms, c.text) for c in status.cues]
    return Response(content=to_webvtt(cues), media_type="text/vtt; charset=utf-8")


@router.post("/subtitles/{video_id}/{language}")
async def start_subtitles(
    request: Request, video_id: str, language: str
) -> SubtitleStatus:
    return await _subtitles(request, video_id, language, start=True)


@router.get("/subtitles/{video_id}/{language}")
async def subtitle_status(
    request: Request, video_id: str, language: str
) -> SubtitleStatus:
    return await _subtitles(request, video_id, language, start=False)


@router.get("/thumbnail")
async def thumbnail(request: Request, src: str, style: ThumbnailStyle) -> Response:
    png = await services(request).thumbnails.get(src, style)
    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=604800, immutable"},
    )


@router.get("/profiles/{profile}/state")
async def profile_state(request: Request, profile: str) -> ProfileState:
    return services(request).profiles.load(profile)


class ProfileRevision(BaseModel):
    revision: int


@router.get("/profiles/{profile}/revision")
async def profile_revision(request: Request, profile: str) -> ProfileRevision:
    return ProfileRevision(revision=services(request).profiles.revision(profile))


@router.put("/profiles/{profile}/state", response_model=ProfileState)
async def save_profile_state(
    request: Request, profile: str, body: ProfileSave
) -> ProfileState | JSONResponse:
    """409 with the current state when `base` is out of date."""
    try:
        return services(request).profiles.save(profile, body.base, body.state)
    except ProfileConflict as conflict:
        return JSONResponse(status_code=409, content=conflict.current.model_dump())
    except StateTooLarge as e:
        log.warning("profile %s was not saved: %s", profile, e)
        raise
