import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from svtsubs.config import Settings
from svtsubs.services import build_services
from svtsubs.web.app import create_app
from tests.fakes import FakeTranslator
from tests.svt_stub import stub_http


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    tv = tmp_path / "tv"
    tv.mkdir()
    (tv / "index.html").write_text("<p>tv app</p>")
    settings = Settings(data_dir=tmp_path / "data", tv_app_dir=tv)
    services = build_services(settings, translator=FakeTranslator(), http=stub_http())
    with TestClient(create_app(services)) as client:
        yield client


def test_config_lists_languages(client: TestClient) -> None:
    body = client.get("/api/config").json()

    assert body["default_language"] == "en"
    assert {"en", "zh-Hans"} <= {lang["code"] for lang in body["languages"]}


def test_catalog_endpoints(client: TestClient) -> None:
    rows = client.get("/api/catalog/start").json()
    assert rows[0]["name"] == "Vi rekommenderar"
    assert rows[0]["items"][0]["kind"] in {"show", "episode", "movie", "clip"}
    assert client.get("/api/catalog/categories").json()[0]["id"] == "serier"
    assert client.get("/api/catalog/categories/serier").json()
    hits = client.get("/api/catalog/search", params={"q": "bron"}).json()
    assert any(hit["drm"] for hit in hits)
    details = client.get(
        "/api/catalog/details", params={"path": "/charles-dickens-lilla-dorrit"}
    ).json()
    assert details["seasons"][0]["episodes"][0]["video_id"] == "jgWYJva"


def test_details_errors(client: TestClient) -> None:
    assert (
        client.get("/api/catalog/details", params={"path": "/missing"}).status_code
        == 404
    )
    response = client.get(
        "/api/catalog/details", params={"path": "https://example.com/x"}
    )
    assert response.status_code == 400
    assert "SVT Play" in response.json()["detail"]


def test_playback(client: TestClient) -> None:
    body = client.get("/api/playback/KPBAr3R").json()

    assert body["drm"] is False
    assert body["has_subtitles"] is True
    assert body["stream_url"].endswith(".m3u8")


def test_subtitles_start_poll_and_vtt(client: TestClient) -> None:
    assert client.get("/api/subtitles/abc/en.vtt").status_code == 404
    assert client.post("/api/subtitles/abc/xx").status_code == 400
    assert client.get("/api/subtitles/../en").status_code in (400, 404)

    started = client.post("/api/subtitles/abc/en").json()
    assert started["state"] in {"translating", "done"}
    deadline = time.time() + 5
    while (status := client.get("/api/subtitles/abc/en").json())["state"] != "done":
        assert time.time() < deadline
        time.sleep(0.01)

    assert [c["text"] for c in status["cues"]] == ["[en] HEJ", "[en] HEJ DÅ"]
    vtt = client.get("/api/subtitles/abc/en.vtt")
    assert vtt.headers["content-type"].startswith("text/vtt")
    assert "[en] HEJ DÅ" in vtt.text


def test_original_swedish_subtitles(client: TestClient) -> None:
    for method in (client.post, client.get):
        body = method("/api/subtitles/abc/sv").json()
        assert body["state"] == "done"
        assert body["language"] == "sv"
        assert [c["text"] for c in body["cues"]] == ["Hej", "Hej då"]

    vtt = client.get("/api/subtitles/abc/sv.vtt")
    assert "Hej då" in vtt.text

    unavailable = client.get("/api/subtitles/jdqBoNa/sv").json()
    assert unavailable["state"] == "unavailable"

    missing = client.get("/api/subtitles/gone404/sv").json()
    assert missing["state"] == "failed"


def test_thumbnail_endpoint(client: TestClient) -> None:
    src = "https://www.svtstatic.se/image/custom/400/1/2"
    response = client.get("/api/thumbnail", params={"src": src, "style": "teletext"})

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert "max-age" in response.headers["cache-control"]
    bad = client.get(
        "/api/thumbnail", params={"src": "https://x.example/a", "style": "pixel"}
    )
    assert bad.status_code == 400
    assert (
        client.get("/api/thumbnail", params={"src": src, "style": "sepia"}).status_code
        == 422
    )


def test_pages_are_served(client: TestClient) -> None:
    assert client.get("/", follow_redirects=False).headers["location"] == "/tv/"
    assert "tv app" in client.get("/tv/").text


def test_catalog_translate_returns_ready_texts_and_counts_the_rest(
    client: TestClient,
) -> None:
    body = {"language": "zh-Hans", "texts": ["Vi rekommenderar", "Serier"]}
    first = client.post("/api/catalog/translate", json=body).json()
    assert first == {"translations": {}, "pending": 2, "error": None}

    deadline = time.monotonic() + 5
    while (later := client.post("/api/catalog/translate", json=body).json())["pending"]:
        assert time.monotonic() < deadline
        time.sleep(0.02)
    assert later["translations"]["Serier"] == "[zh-Hans] SERIER"

    unknown = {"language": "xx", "texts": ["Serier"]}
    assert client.post("/api/catalog/translate", json=unknown).status_code == 400


def test_large_responses_are_compressed(client: TestClient) -> None:
    response = client.get("/api/catalog/start", headers={"Accept-Encoding": "gzip"})
    assert response.headers.get("content-encoding") == "gzip"


def test_profile_state_is_kept_and_saves_from_old_revisions_are_refused(
    client: TestClient,
) -> None:
    url = "/api/profiles/default/state"
    assert client.get(url).json() == {"revision": 0, "state": None}

    saved = client.put(url, json={"base": 0, "state": {"history": {"a": 1}}})
    assert saved.json() == {"revision": 1, "state": {"history": {"a": 1}}}
    assert client.get(url).json()["state"] == {"history": {"a": 1}}

    stale = client.put(url, json={"base": 0, "state": {"history": {}}})
    assert stale.status_code == 409
    assert stale.json() == {"revision": 1, "state": {"history": {"a": 1}}}
    assert client.put(url, json={"base": 1, "state": {}}).json()["revision"] == 2
    assert client.get("/api/profiles/default/revision").json() == {"revision": 2}


def test_profile_names_and_sizes_are_limited(client: TestClient) -> None:
    assert client.get("/api/profiles/..%2Fetc/state").status_code in {400, 404}
    assert client.get("/api/profiles/Bad Name/state").status_code == 400
    huge = {"blob": "x" * 2_100_000}
    response = client.put(
        "/api/profiles/default/state", json={"base": 0, "state": huge}
    )
    assert response.status_code == 400
    assert client.get("/api/profiles/default/state").json()["revision"] == 0


def test_unreadable_profile_starts_over(client: TestClient, tmp_path: Path) -> None:
    url = "/api/profiles/default/state"
    client.put(url, json={"base": 0, "state": {"a": 1}})
    (tmp_path / "data" / "profiles" / "default.json").write_text("{trunc")
    assert client.get(url).json() == {"revision": 0, "state": None}
    assert client.put(url, json={"base": 0, "state": {"b": 2}}).json()["revision"] == 1
    assert client.get("/api/profiles/default%0A/state").status_code == 400
