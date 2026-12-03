import asyncio
from collections.abc import AsyncIterator
from pathlib import Path

import pytest

from svtsubs.config import Settings
from svtsubs.downloads.downloader import DownloadError, ProgressCallback
from svtsubs.downloads.jobs import (
    JobNotFoundError,
    JobQueue,
    JobRejectedError,
    JobState,
)
from svtsubs.languages import get_language
from svtsubs.services import Services, build_services
from tests.fakes import FakeTranslator
from tests.svt_stub import stub_http

EPISODE = "/video/KrJXma1/charles-dickens-lilla-dorrit/avsnitt-1"
EN = get_language("en")


class FakeDownloader:
    def __init__(self, fail: bool = False) -> None:
        self.calls: list[tuple[str, Path]] = []
        self.fail = fail

    async def download(
        self, page_url: str, output_base: Path, on_progress: ProgressCallback
    ) -> Path:
        self.calls.append((page_url, output_base))
        on_progress(0.5)
        if self.fail:
            raise DownloadError("network down")
        output = output_base.with_name(output_base.name + ".mkv")
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"video")
        return output


def make(
    tmp_path: Path, downloader: FakeDownloader, translator: FakeTranslator | None = None
) -> Services:
    settings = Settings(data_dir=tmp_path / "data", media_dir=tmp_path / "media")
    return build_services(
        settings,
        translator=translator or FakeTranslator(),
        downloader=downloader,
        http=stub_http(),
    )


@pytest.fixture
async def services(tmp_path: Path) -> AsyncIterator[Services]:
    services = make(tmp_path, FakeDownloader())
    yield services
    await services.aclose()


async def test_job_downloads_video_and_both_subtitles(
    services: Services, tmp_path: Path
) -> None:
    job = await services.jobs.submit(EPISODE, EN)
    await services.jobs.run_job(job)

    assert job.state is JobState.DONE, job.error
    folder = tmp_path / "media/tv/Charles Dickens Lilla Dorrit/Season 01"
    base = "Charles Dickens Lilla Dorrit - S01E01 - Avsnitt 1"
    assert (folder / f"{base}.mkv").read_bytes() == b"video"
    assert "Hej då" in (folder / f"{base}.sv.srt").read_text()
    assert "[en] HEJ DÅ" in (folder / f"{base}.en.srt").read_text()
    downloader = services.jobs._downloader
    assert isinstance(downloader, FakeDownloader)
    assert downloader.calls[0][0] == "https://www.svtplay.se" + EPISODE


async def test_rejects_shows_drm_and_unknown_links(services: Services) -> None:
    with pytest.raises(JobRejectedError, match="show"):
        await services.jobs.submit("/charles-dickens-lilla-dorrit", EN)
    with pytest.raises(JobRejectedError, match="DRM"):
        await services.jobs.submit("/video/8qbz1Ax/bron-over-floden-kwai", EN)
    with pytest.raises(JobRejectedError):
        await services.jobs.submit("/nope", EN)


async def test_duplicate_submit_returns_existing_job(services: Services) -> None:
    first = await services.jobs.submit(EPISODE, EN)
    second = await services.jobs.submit(EPISODE, EN)
    other_language = await services.jobs.submit(EPISODE, get_language("zh-Hans"))

    assert first.id == second.id
    assert other_language.id != first.id
    assert len(services.jobs.list()) == 2


async def test_failed_download_can_be_retried_without_redownloading_subs(
    tmp_path: Path,
) -> None:
    downloader = FakeDownloader(fail=True)
    translator = FakeTranslator()
    services = make(tmp_path, downloader, translator)
    job = await services.jobs.submit(EPISODE, EN)

    await services.jobs.run_job(job)
    assert job.state is JobState.FAILED and job.error and "network down" in job.error

    downloader.fail = False
    services.jobs.retry(job.id)
    assert job.state is JobState.QUEUED
    await services.jobs.run_job(job)
    assert job.state is JobState.DONE
    assert len(translator.calls) == 1
    await services.aclose()


async def test_existing_video_is_not_downloaded_again(services: Services) -> None:
    job = await services.jobs.submit(EPISODE, EN)
    await services.jobs.run_job(job)
    again = await services.jobs.submit(EPISODE, get_language("de"))
    await services.jobs.run_job(again)

    downloader = services.jobs._downloader
    assert isinstance(downloader, FakeDownloader)
    assert len(downloader.calls) == 1
    assert again.state is JobState.DONE


async def test_queue_survives_restart_and_resumes_running_jobs(tmp_path: Path) -> None:
    services = make(tmp_path, FakeDownloader())
    job = await services.jobs.submit(EPISODE, EN)
    job.state = JobState.RUNNING
    services.jobs._save()
    await services.aclose()

    restarted = make(tmp_path, FakeDownloader())
    jobs = restarted.jobs.list()
    assert [(j.id, j.state) for j in jobs] == [(job.id, JobState.QUEUED)]

    worker = asyncio.create_task(restarted.jobs.run_forever())
    while restarted.jobs.list()[0].state is not JobState.DONE:
        await asyncio.sleep(0.01)
    worker.cancel()
    await restarted.aclose()


async def test_remove_refuses_running_job(services: Services) -> None:
    job = await services.jobs.submit(EPISODE, EN)
    job.state = JobState.RUNNING
    with pytest.raises(JobRejectedError):
        services.jobs.remove(job.id)
    job.state = JobState.DONE
    services.jobs.remove(job.id)
    assert services.jobs.list() == []


def test_queue_type_is_exported() -> None:
    assert JobQueue.__name__ == "JobQueue"


async def test_translation_failure_keeps_the_video(tmp_path: Path) -> None:
    services = make(tmp_path, FakeDownloader(), FakeTranslator(fail_times=10))
    job = await services.jobs.submit(EPISODE, EN)

    await services.jobs.run_job(job)

    assert job.state is JobState.FAILED
    assert job.error and "fake failure" in job.error
    assert list((tmp_path / "media").rglob("*.mkv"))
    await services.aclose()


async def test_worker_survives_a_crashing_job(services: Services) -> None:
    job = await services.jobs.submit(EPISODE, EN)

    def broken_save() -> None:
        raise OSError("disk full")

    services.jobs._save = broken_save  # type: ignore[method-assign]
    worker = asyncio.create_task(services.jobs.run_forever())
    while job.state is not JobState.FAILED:
        await asyncio.sleep(0.01)
    assert not worker.done()
    worker.cancel()


async def test_unknown_job_id(services: Services) -> None:
    with pytest.raises(JobNotFoundError):
        services.jobs.retry("nope")
