"""HTTP API used by the TV app."""

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from svtsubs.languages import LANGUAGES, get_language
from svtsubs.services import Services
from svtsubs.subtitle_service import SubtitleState, SubtitleStatus
from svtsubs.subtitles import Cue, to_webvtt
from svtsubs.svt import Category, Details, Item, Row, path_from_url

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


@router.get("/subtitles/{video_id}/{language}.vtt")
async def subtitle_file(request: Request, video_id: str, language: str) -> Response:
    status = services(request).subtitles.status(video_id, get_language(language))
    if status.state is not SubtitleState.DONE:
        return Response(status_code=404, content=f"subtitles are {status.state}")
    cues = [Cue(c.start_ms, c.end_ms, c.text) for c in status.cues]
    return Response(content=to_webvtt(cues), media_type="text/vtt; charset=utf-8")


@router.post("/subtitles/{video_id}/{language}")
async def start_subtitles(
    request: Request, video_id: str, language: str
) -> SubtitleStatus:
    return services(request).subtitles.start(video_id, get_language(language))


@router.get("/subtitles/{video_id}/{language}")
async def subtitle_status(
    request: Request, video_id: str, language: str
) -> SubtitleStatus:
    return services(request).subtitles.status(video_id, get_language(language))
