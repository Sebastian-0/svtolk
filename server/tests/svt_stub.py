"""An offline stand-in for SVT's APIs, served from recorded fixtures."""

import json

import httpx

from tests.conftest import load_json

VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHej\n\n00:00:03.000 --> 00:00:04.000\nHej då\n"

DETAILS = {
    "/charles-dickens-lilla-dorrit": "details_series.json",
    "/video/KrJXma1/charles-dickens-lilla-dorrit/avsnitt-1": "details_episode.json",
    "/video/8qbz1Ax/bron-over-floden-kwai": "details_movie.json",
}
UPCOMING = "/video/KUpcom1/charles-dickens-lilla-dorrit/avsnitt-9"


def video_json(video_id: str) -> dict[str, object]:
    if video_id == "jdqBoNa":
        data: dict[str, object] = load_json("video_jR5mp6W.json")
    else:
        data = load_json("video_KPBAr3R.json")
    data["svtId"] = video_id
    return data


def handler(request: httpx.Request) -> httpx.Response:
    url = str(request.url)
    if url.startswith("https://api.svt.se/contento/graphql"):
        body = json.loads(request.content)
        name = body["query"].split("(")[0].split()[1]
        variables = body["variables"]
        if name == "Details" and variables["path"] == UPCOMING:
            data = load_json("details_episode.json")
            data["data"]["detailsPageByPath"]["item"][
                "validFrom"
            ] = "2099-01-01T20:00:00+01:00"
            return httpx.Response(200, json=data)
        if name == "Details":
            fixture = DETAILS.get(variables["path"], "details_missing.json")
        else:
            fixture = {
                "Start": "start.json",
                "Categories": "categories.json",
                "CategoryPage": "category_serier.json",
                "Search": "search_bron.json",
            }[name]
        return httpx.Response(200, json=load_json(fixture))
    if url == "https://api.svt.se/video/gone404":
        return httpx.Response(503)
    if url.startswith("https://api.svt.se/video/"):
        return httpx.Response(200, json=video_json(url.rsplit("/", 1)[1]))
    if url.startswith("https://www.svtstatic.se/image/"):
        from tests.test_thumbnails import photo

        return httpx.Response(200, content=photo())
    if url.endswith(".vtt"):
        return httpx.Response(200, text=VTT)
    return httpx.Response(404)


def stub_http() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))
