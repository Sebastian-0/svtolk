import copy
import json
from datetime import UTC, datetime
from collections.abc import AsyncIterator

import httpx
import pytest
import respx

from svtsubs.svt import ItemKind, NotFoundError, SvtClient, SvtError, path_from_url
from svtsubs.svt import parse
from svtsubs.svt.client import GRAPHQL_URL
from tests.conftest import load_json


@pytest.fixture
async def client() -> AsyncIterator[SvtClient]:
    async with httpx.AsyncClient() as http:
        yield SvtClient(http)


@pytest.mark.parametrize(
    ("url", "path"),
    [
        (
            "https://www.svtplay.se/charles-dickens-lilla-dorrit",
            "/charles-dickens-lilla-dorrit",
        ),
        (
            "https://www.svtplay.se/video/KrJXma1/charles-dickens-lilla-dorrit/avsnitt-1?id=x",
            "/video/KrJXma1/charles-dickens-lilla-dorrit/avsnitt-1",
        ),
        ("svtplay.se/bron/", "/bron"),
        ("  https://SVTPLAY.SE/bron#top ", "/bron"),
        ("/video/abc/x?start=auto", "/video/abc/x"),
    ],
)
def test_path_from_url(url: str, path: str) -> None:
    assert path_from_url(url) == path


@pytest.mark.parametrize(
    "url",
    ["https://example.com/bron", "https://www.svtplay.se/", "https://evilsvtplay.se/x"],
)
def test_path_from_url_rejects(url: str) -> None:
    with pytest.raises(ValueError):
        path_from_url(url)


def test_parse_start_rows_skip_empty_and_keep_kinds() -> None:
    rows = parse.parse_start(load_json("start.json")["data"])

    assert [r.name for r in rows][:2] == ["Vi rekommenderar", "Nytt på Play"]
    assert "Fortsätt titta" not in [r.name for r in rows]
    kinds = {item.kind for row in rows for item in row.items}
    assert kinds == {ItemKind.SHOW, ItemKind.EPISODE, ItemKind.MOVIE, ItemKind.CLIP}
    for item in (item for row in rows for item in row.items):
        assert item.image_url and item.image_url.startswith(
            "https://www.svtstatic.se/image/"
        )
        assert (item.video_id is None) == (item.kind is ItemKind.SHOW)


def test_parse_search_marks_drm() -> None:
    items = parse.parse_search(load_json("search_bron.json")["data"])

    by_title = {item.title: item for item in items}
    assert by_title["Bron över floden Kwai"].drm is True
    assert by_title["Bron över floden Kwai"].kind is ItemKind.MOVIE
    assert by_title["Bronsålderns kollaps"].drm is False


def test_parse_category_flattens_tabs() -> None:
    rows = parse.parse_category_page(load_json("category_serier.json")["data"])

    assert rows[0].name == "Vi rekommenderar"
    assert len(rows) > 2


def test_parse_series_details_has_numbered_seasons() -> None:
    details = parse.parse_details(load_json("details_series.json")["data"])

    assert details is not None
    assert details.item.kind is ItemKind.SHOW
    assert details.item.title == "Charles Dickens: Lilla Dorrit"
    episode = details.seasons[0].episodes[0]
    assert episode.kind is ItemKind.EPISODE
    assert (episode.season, episode.episode) == (1, 1)
    assert episode.video_id == "jgWYJva"
    assert episode.show_title == "Charles Dickens: Lilla Dorrit"
    assert episode.show_path == details.item.path
    assert episode.show_id == details.item.id


def test_parse_episode_details_reads_season_from_position() -> None:
    details = parse.parse_details(load_json("details_episode.json")["data"])

    assert details is not None
    assert details.seasons == []
    assert (details.item.season, details.item.episode) == (1, 1)
    assert (
        details.item.subtitle == "Charles Dickens: Lilla Dorrit · Säsong 1 — Avsnitt 1"
    )


def test_parse_details_missing() -> None:
    assert parse.parse_details(load_json("details_missing.json")["data"]) is None


def test_parse_item_ignores_unknown_types() -> None:
    assert parse.parse_item({"__typename": "Playlist", "svtId": "x"}) is None
    assert parse.parse_item(None) is None


def test_parse_video_open_with_subtitles() -> None:
    video = parse.parse_video(load_json("video_KPBAr3R.json"))

    assert video.drm is False
    assert video.stream_url and video.stream_url.endswith(".m3u8")
    best = video.best_subtitle()
    assert best is not None and best.kind == "caption-sdh"


def test_parse_video_drm_without_subtitles() -> None:
    video = parse.parse_video(load_json("video_jR5mp6W.json"))

    assert video.drm is True
    assert video.best_subtitle() is None


@respx.mock
async def test_client_details_and_errors(client: SvtClient) -> None:
    route = respx.post(GRAPHQL_URL).respond(json=load_json("details_series.json"))

    details = await client.details("/charles-dickens-lilla-dorrit")

    assert details.item.id == "e5dV99X"
    sent = json.loads(route.calls[0].request.content)
    assert sent["variables"] == {"path": "/charles-dickens-lilla-dorrit"}

    route.respond(json=load_json("details_missing.json"))
    with pytest.raises(NotFoundError):
        await client.details("/nope")

    route.respond(json={"errors": [{"message": "boom"}]})
    with pytest.raises(SvtError, match="boom"):
        await client.start()

    route.respond(status_code=503)
    with pytest.raises(SvtError):
        await client.categories()


@respx.mock
async def test_client_video_not_found(client: SvtClient) -> None:
    respx.get("https://api.svt.se/video/zzz").respond(status_code=404)

    with pytest.raises(NotFoundError):
        await client.video("zzz")


async def test_client_blank_search_skips_request(client: SvtClient) -> None:
    assert await client.search("   ") == []


@pytest.mark.live
async def test_live_catalogue(client: SvtClient) -> None:
    rows = await client.start()
    assert rows and rows[0].items
    categories = await client.categories()
    assert any(c.id == "serier" for c in categories)
    assert await client.category("serier")
    assert await client.search("bron")


@respx.mock
async def test_client_maps_garbage_to_svt_error(client: SvtClient) -> None:
    route = respx.post(GRAPHQL_URL).respond(text="<html>down</html>")
    with pytest.raises(SvtError, match="JSON"):
        await client.start()

    route.respond(json={"data": {"unexpected": 1}})
    with pytest.raises(SvtError, match="unexpected"):
        await client.start()

    respx.get("https://api.svt.se/video/x").respond(json={"no": "id"})
    with pytest.raises(SvtError):
        await client.video("x")


def test_details_kicker_has_type_and_year() -> None:
    series = parse.parse_details(load_json("details_series.json")["data"])
    movie = parse.parse_details(load_json("details_movie.json")["data"])
    news = parse.parse_details(load_json("details_news.json")["data"])

    assert series is not None and series.kicker == "Brittisk dramaserie · 2008"
    assert movie is not None and movie.kicker == "Brittisk långfilm från 1957"
    assert news is not None and news.kicker.startswith("Nyheter")


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (
            {
                "shortDescription": "Svensk serie",
                "episodes": [
                    {"__typename": "Episode", "productionYear": 2019},
                    {"__typename": "Episode", "productionYear": 2023},
                ],
            },
            "Svensk serie · 2019–2023",
        ),
        (
            {
                "shortDescription": "x" * 60,
                "genres": [
                    {"name": "Drama", "type": "Editorial"},
                    {"name": "Serier", "type": "Main"},
                ],
            },
            "Serier",
        ),
        ({}, ""),
    ],
)
def test_kicker_rules(raw: dict[str, object], expected: str) -> None:
    assert parse.kicker(raw) == expected


def test_kicker_ignores_clips_nulls_and_years_already_given() -> None:
    raw = {
        "shortDescription": "Svensk serie från 2021",
        "genres": [None, {"name": "Serier", "type": "Main"}],
        "seasons": [
            None,
            {"episodes": [None, {"__typename": "Episode", "productionYear": 2019}]},
        ],
        "episodes": [{"__typename": "Clip", "productionYear": 2024}],
    }
    assert parse.kicker(raw) == "Svensk serie från 2021"

    raw["shortDescription"] = "Svensk serie"
    assert parse.kicker(raw) == "Svensk serie · 2019"


def test_details_keep_only_the_next_broadcast_that_hasnt_aired() -> None:
    data = copy.deepcopy(load_json("details_news.json")["data"])
    seasons = data["detailsPageByPath"]["item"]["seasons"]
    seasons[0]["episodes"][0]["validFrom"] = "2027-01-10T19:30:00+01:00"
    seasons[0]["episodes"][1]["validFrom"] = "2027-01-03T19:30:00+01:00"
    for day, episode in zip((9, 5, 7), seasons[1]["episodes"]):
        episode["validFrom"] = f"2027-02-0{day}T18:00:00+01:00"
    now = datetime(2027, 1, 4, 12, 0, tzinfo=UTC)

    details = parse.parse_details(data, now=now)

    assert details is not None
    first = details.seasons[0].episodes
    assert [e.video_id for e in first] == [
        e["videoSvtId"] for e in seasons[0]["episodes"]
    ]
    assert first[0].available_from == datetime.fromisoformat(
        "2027-01-10T19:30:00+01:00"
    )
    assert all(e.available_from is None for e in first[1:])
    only_upcoming = details.seasons[1].episodes
    assert [e.video_id for e in only_upcoming] == [
        seasons[1]["episodes"][1]["videoSvtId"]
    ]


def test_episode_numbers_only_for_episodes_placed_in_a_season() -> None:
    news = parse.parse_details(load_json("details_news.json")["data"])
    series = parse.parse_details(load_json("details_series.json")["data"])

    assert news is not None and series is not None
    assert {e.episode for s in news.seasons for e in s.episodes} == {None}
    assert series.seasons[0].episodes[1].episode == 2


def test_a_link_to_an_unaired_episode_still_opens_its_page() -> None:
    data = copy.deepcopy(load_json("details_episode.json")["data"])
    data["detailsPageByPath"]["item"]["validFrom"] = "2027-01-10T19:30:00+01:00"

    details = parse.parse_details(data, now=datetime(2027, 1, 4, tzinfo=UTC))

    assert details is not None and details.item.available_from is not None


def test_kicker_ignores_years_of_unaired_episodes() -> None:
    raw = {
        "shortDescription": "Svensk serie",
        "episodes": [
            {"__typename": "Episode", "productionYear": 2026},
            {
                "__typename": "Episode",
                "productionYear": 2027,
                "validFrom": "2027-02-01T20:00:00+01:00",
            },
        ],
    }
    now = datetime(2027, 1, 4, tzinfo=UTC)
    assert parse.kicker(raw, now) == "Svensk serie · 2026"


def test_falls_back_to_aired_loose_episodes_when_seasons_have_none() -> None:
    data = copy.deepcopy(load_json("details_news.json")["data"])
    item = data["detailsPageByPath"]["item"]
    for season in item["seasons"]:
        for episode in season["episodes"]:
            episode["validFrom"] = "2099-01-01T18:00:00+01:00"

    details = parse.parse_details(data, now=datetime(2027, 1, 4, tzinfo=UTC))

    assert details is not None
    assert details.seasons[-1].name == "Avsnitt"
    assert all(e.available_from is None for e in details.seasons[-1].episodes)


def test_shows_carry_their_episode_count_and_next_episode() -> None:
    raw = {
        "__typename": "TvSeries",
        "svtId": "s1",
        "name": "Julkalendern",
        "urls": {"svtplay": "/julkalendern"},
        "numberOfActiveEpisodes": 4,
        "nextEpisodeAvailable": "2026-12-05T02:00:00+01:00",
    }
    show = parse.parse_item(raw)
    assert show is not None
    assert show.episode_count == 4
    assert show.next_episode_at == datetime.fromisoformat("2026-12-05T02:00:00+01:00")

    raw["nextEpisodeAvailable"] = None
    assert (parse.parse_item(raw) or show).next_episode_at is None


def test_episodes_carry_their_credits_and_intro() -> None:
    raw: dict[str, object] = {
        "__typename": "Episode",
        "svtId": "e1",
        "name": "Avsnitt 1",
        "urls": {"svtplay": "/video/e1/bonusfamiljen/avsnitt-1"},
        "positionInSeason": "Säsong 1 — Avsnitt 1",
        "endCreditStart": 2605,
        "intro": {"startSeconds": 12, "endSeconds": 70},
    }
    episode = parse.parse_item(raw)
    assert episode is not None
    assert (episode.credits_at, episode.intro_start, episode.intro_end) == (
        2605,
        12,
        70,
    )

    raw["intro"] = None
    without = parse.parse_item(raw)
    assert without is not None and without.intro_start is None

    raw["endCreditStart"] = 2604.6
    rounded = parse.parse_item(raw)
    assert rounded is not None and rounded.credits_at == 2605
