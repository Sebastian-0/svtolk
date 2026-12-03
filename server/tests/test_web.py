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
from tests.test_jobs import EPISODE, FakeDownloader


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    tv = tmp_path / "tv"
    tv.mkdir()
    (tv / "index.html").write_text("<p>tv app</p>")
    settings = Settings(
        data_dir=tmp_path / "data", media_dir=tmp_path / "media", tv_app_dir=tv
    )
    services = build_services(
        settings,
        translator=FakeTranslator(),
        downloader=FakeDownloader(),
        http=stub_http(),
    )
    with TestClient(create_app(services)) as client:
        yield client


def test_config_lists_languages(client: TestClient) -> None:
    body = client.get("/api/config").json()

    assert body["default_language"] == "en"
    assert {"en", "zh-Hans", "zh-Hant"} <= {lang["code"] for lang in body["languages"]}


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
    response = client.post("/api/resolve", json={"url": "https://example.com/x"})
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


def test_jobs_lifecycle(client: TestClient) -> None:
    created = client.post(
        "/api/jobs",
        json={"path": "https://www.svtplay.se" + EPISODE, "language": "zh-Hans"},
    )
    assert created.status_code == 201
    job_id = created.json()["id"]

    deadline = time.time() + 5
    while (job := client.get("/api/jobs").json()[0])["state"] != "done":
        assert job["state"] != "failed", job["error"]
        assert time.time() < deadline
        time.sleep(0.01)

    drm = client.post(
        "/api/jobs",
        json={"path": "/video/8qbz1Ax/bron-over-floden-kwai", "language": "en"},
    )
    assert drm.status_code == 422
    assert client.delete(f"/api/jobs/{job_id}").status_code == 204
    assert client.delete(f"/api/jobs/{job_id}").status_code == 404


def test_pages_are_served(client: TestClient) -> None:
    assert client.get("/", follow_redirects=False).headers["location"] == "/downloads/"
    assert "SVT Play downloads" in client.get("/downloads/").text
    assert "tv app" in client.get("/tv/").text
