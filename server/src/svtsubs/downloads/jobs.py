"""A persistent queue of downloads: video for Plex plus Swedish and translated subtitles."""

import asyncio
import json
import logging
import time
import uuid
from enum import StrEnum
from pathlib import Path

from pydantic import BaseModel

from svtsubs.downloads import library
from svtsubs.downloads.downloader import DownloadError, VideoDownloader
from svtsubs.languages import Language, get_language
from svtsubs.subtitle_service import NoSubtitlesError, SubtitleService, SubtitleState
from svtsubs.subtitles import to_srt
from svtsubs.svt import Item, SvtClient, SvtError
from svtsubs.translation import TranslationError

log = logging.getLogger(__name__)

SVTPLAY = "https://www.svtplay.se"


class JobRejectedError(ValueError):
    pass


class JobNotFoundError(LookupError):
    pass


class JobState(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


class Job(BaseModel):
    id: str
    item: Item
    language: str
    state: JobState
    download_progress: float = 0.0
    subtitles: str = ""
    """Human-readable subtitle status, e.g. "translating 40/512"."""
    error: str | None = None
    created_at: float


class JobQueue:
    def __init__(
        self,
        svt: SvtClient,
        subtitles: SubtitleService,
        downloader: VideoDownloader,
        media_root: Path,
        state_file: Path,
    ) -> None:
        self._svt = svt
        self._subtitles = subtitles
        self._downloader = downloader
        self._media_root = media_root
        self._state_file = state_file
        self._jobs: dict[str, Job] = {}
        self._wakeup = asyncio.Event()
        self._load()

    def _load(self) -> None:
        if not self._state_file.exists():
            return
        for raw in json.loads(self._state_file.read_text(encoding="utf-8")):
            job = Job.model_validate(raw)
            if job.state is JobState.RUNNING:
                job.state = JobState.QUEUED
            self._jobs[job.id] = job
        self._wakeup.set()

    def _save(self) -> None:
        self._state_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._state_file.with_suffix(".tmp")
        tmp.write_text(
            json.dumps([j.model_dump(mode="json") for j in self._jobs.values()]),
            encoding="utf-8",
        )
        tmp.replace(self._state_file)

    def list(self) -> list[Job]:
        jobs = sorted(self._jobs.values(), key=lambda j: j.created_at, reverse=True)
        return [self._with_live_subtitles(job) for job in jobs]

    def _with_live_subtitles(self, job: Job) -> Job:
        if job.state is not JobState.RUNNING or job.item.video_id is None:
            return job
        status = self._subtitles.status(job.item.video_id, get_language(job.language))
        if status.state is SubtitleState.TRANSLATING:
            text = f"translating {status.translated}/{status.total or '?'}"
            return job.model_copy(update={"subtitles": text})
        return job

    async def submit(self, path: str, language: Language) -> Job:
        """Resolves an svtplay.se path and queues it. Raises JobRejectedError."""
        try:
            details = await self._svt.details(path)
        except SvtError as e:
            raise JobRejectedError(str(e)) from e
        item = details.item
        if item.video_id is None:
            raise JobRejectedError(f"{item.title} is a show; pick an episode")
        if item.drm:
            raise JobRejectedError(f"{item.title} is copy-protected (DRM)")
        for job in self._jobs.values():
            if (
                job.item.video_id == item.video_id
                and job.language == language.code
                and job.state in (JobState.QUEUED, JobState.RUNNING)
            ):
                return job
        job = Job(
            id=uuid.uuid4().hex[:12],
            item=item,
            language=language.code,
            state=JobState.QUEUED,
            created_at=time.time(),
        )
        self._jobs[job.id] = job
        self._save()
        self._wakeup.set()
        return job

    def _get(self, job_id: str) -> Job:
        try:
            return self._jobs[job_id]
        except KeyError:
            raise JobNotFoundError(f"no such job: {job_id}") from None

    def retry(self, job_id: str) -> Job:
        job = self._get(job_id)
        if job.state is JobState.FAILED:
            job.state, job.error = JobState.QUEUED, None
            self._save()
            self._wakeup.set()
        return job

    def remove(self, job_id: str) -> None:
        job = self._get(job_id)
        if job.state is JobState.RUNNING:
            raise JobRejectedError("cannot remove a running job")
        del self._jobs[job_id]
        self._save()

    def _next(self) -> Job | None:
        queued = [j for j in self._jobs.values() if j.state is JobState.QUEUED]
        return min(queued, key=lambda j: j.created_at) if queued else None

    async def run_forever(self) -> None:
        while True:
            job = self._next()
            if job is None:
                self._wakeup.clear()
                await self._wakeup.wait()
                continue
            try:
                await self.run_job(job)
            except Exception:
                log.exception("job %s crashed", job.id)
                job.state, job.error = JobState.FAILED, "internal error; see the logs"

    async def run_job(self, job: Job) -> None:
        job.state, job.error, job.download_progress = JobState.RUNNING, None, 0.0
        self._save()
        results = await asyncio.gather(
            self._download(job), self._write_subtitles(job), return_exceptions=True
        )
        errors = []
        for result in results:
            if isinstance(result, (DownloadError, SvtError, TranslationError, OSError)):
                errors.append(str(result))
            elif isinstance(result, BaseException):
                log.error("job %s crashed", job.id, exc_info=result)
                errors.append(repr(result))
        if errors:
            log.warning("job %s failed: %s", job.id, "; ".join(errors))
            job.state, job.error = JobState.FAILED, "; ".join(errors)
        else:
            job.state = JobState.DONE
        self._save()

    async def _download(self, job: Job) -> None:
        video = library.video_path(library.media_base(self._media_root, job.item))
        if video.exists():
            job.download_progress = 1.0
            return

        def on_progress(value: float) -> None:
            job.download_progress = value

        await self._downloader.download(
            SVTPLAY + job.item.path,
            library.media_base(self._media_root, job.item),
            on_progress,
        )
        job.download_progress = 1.0

    async def _write_subtitles(self, job: Job) -> None:
        assert job.item.video_id is not None
        base = library.media_base(self._media_root, job.item)
        language = get_language(job.language)
        job.subtitles = "fetching"
        try:
            source = await self._subtitles.source(job.item.video_id)
        except NoSubtitlesError:
            job.subtitles = "SVT has no subtitles for this video"
            return
        base.parent.mkdir(parents=True, exist_ok=True)
        library.subtitle_path(base, None).write_text(to_srt(source), encoding="utf-8")
        translated = await self._subtitles.translated(job.item.video_id, language)
        library.subtitle_path(base, language).write_text(
            to_srt(translated), encoding="utf-8"
        )
        job.subtitles = f"Swedish and {language.name}"
