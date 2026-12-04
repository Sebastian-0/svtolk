from collections.abc import Callable
from typing import Any, TypeVar
from urllib.parse import urlparse

import httpx

from svtsubs.svt import parse, queries
from svtsubs.svt.models import Category, Details, Item, Row, VideoInfo

GRAPHQL_URL = "https://api.svt.se/contento/graphql"
VIDEO_URL = "https://api.svt.se/video/{video_id}"


class SvtError(RuntimeError):
    pass


class NotFoundError(SvtError):
    pass


def path_from_url(url: str) -> str:
    """Accepts an svtplay.se link (or a bare path) and returns its path."""
    value = url.strip()
    if value.startswith("/"):
        return value.split("?")[0].split("#")[0]
    if "://" not in value:
        value = "https://" + value
    parsed = urlparse(value)
    host = (parsed.hostname or "").lower()
    if host != "svtplay.se" and not host.endswith(".svtplay.se"):
        raise ValueError(f"not an SVT Play link: {url}")
    if not parsed.path or parsed.path == "/":
        raise ValueError(f"link has no program in it: {url}")
    return parsed.path.rstrip("/")


T = TypeVar("T")


def _parsed(parser: Callable[[Any], T], data: Any) -> T:
    try:
        return parser(data)
    except (KeyError, TypeError, ValueError) as e:
        raise SvtError(f"unexpected SVT catalogue response: {e!r}") from e


class SvtClient:
    """Reads SVT Play's public catalogue and video APIs."""

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._http = http

    async def _graphql(
        self, query: str, variables: dict[str, Any] | None = None
    ) -> Any:
        try:
            response = await self._http.post(
                GRAPHQL_URL, json={"query": query, "variables": variables or {}}
            )
            response.raise_for_status()
        except httpx.HTTPError as e:
            raise SvtError(f"SVT catalogue request failed: {e}") from e
        try:
            body = response.json()
        except ValueError as e:
            raise SvtError("SVT catalogue returned something that isn't JSON") from e
        if body.get("errors"):
            raise SvtError(f"SVT catalogue error: {body['errors'][0].get('message')}")
        return body["data"]

    async def start(self) -> list[Row]:
        return _parsed(parse.parse_start, await self._graphql(queries.START))

    async def categories(self) -> list[Category]:
        return _parsed(parse.parse_categories, await self._graphql(queries.CATEGORIES))

    async def category(self, category_id: str) -> list[Row]:
        data = await self._graphql(queries.CATEGORY_PAGE, {"id": category_id})
        if not data.get("categoryPage"):
            raise NotFoundError(f"no such category: {category_id}")
        return _parsed(parse.parse_category_page, data)

    async def search(self, query: str) -> list[Item]:
        if not query.strip():
            return []
        return _parsed(
            parse.parse_search, await self._graphql(queries.SEARCH, {"query": query})
        )

    async def details(self, path: str) -> Details:
        details = _parsed(
            parse.parse_details, await self._graphql(queries.DETAILS, {"path": path})
        )
        if details is None:
            raise NotFoundError(f"nothing found at {path}")
        return details

    async def video(self, video_id: str) -> VideoInfo:
        try:
            response = await self._http.get(VIDEO_URL.format(video_id=video_id))
        except httpx.HTTPError as e:
            raise SvtError(f"SVT video request failed: {e}") from e
        if response.status_code == 404:
            raise NotFoundError(f"no such video: {video_id}")
        if response.is_error:
            raise SvtError(f"SVT video request failed: HTTP {response.status_code}")
        try:
            return parse.parse_video(response.json())
        except (ValueError, KeyError, TypeError) as e:
            raise SvtError(f"unexpected SVT video response: {e!r}") from e

    async def fetch_bytes(self, url: str, follow_redirects: bool = True) -> bytes:
        try:
            response = await self._http.get(url, follow_redirects=follow_redirects)
            response.raise_for_status()
        except httpx.HTTPError as e:
            raise SvtError(f"download failed: {e}") from e
        return response.content

    async def fetch_text(self, url: str) -> str:
        try:
            response = await self._http.get(url)
            response.raise_for_status()
        except httpx.HTTPError as e:
            raise SvtError(f"download failed: {e}") from e
        response.encoding = "utf-8"
        return response.text
