import asyncio
import logging
import re
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

log = logging.getLogger(__name__)

ProgressCallback = Callable[[float], None]

_SEGMENT = re.compile(r"\[(\d+)/(\d+)\]")


class DownloadError(RuntimeError):
    pass


class VideoDownloader(Protocol):
    async def download(
        self, page_url: str, output_base: Path, on_progress: ProgressCallback
    ) -> Path:
        """Downloads the video at an svtplay.se page to `output_base` + extension."""
        ...


def parse_progress(line: str) -> float | None:
    match = _SEGMENT.search(line)
    if not match:
        return None
    done, total = int(match.group(1)), int(match.group(2))
    return min(done / total, 1.0) if total else None


class SvtplayDl:
    """Runs the svtplay-dl command line tool, which needs ffmpeg on PATH."""

    def __init__(self, executable: str = "svtplay-dl", extension: str = "mkv") -> None:
        self._executable = executable
        self._extension = extension

    def command(self, page_url: str, output_base: Path) -> list[str]:
        return [
            self._executable,
            "--force",
            "--output-format",
            self._extension,
            "--output",
            str(output_base),
            page_url,
        ]

    async def download(
        self, page_url: str, output_base: Path, on_progress: ProgressCallback
    ) -> Path:
        output_base.parent.mkdir(parents=True, exist_ok=True)
        process = await asyncio.create_subprocess_exec(
            *self.command(page_url, output_base),
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        assert process.stderr is not None
        tail: list[str] = []
        try:
            async for raw in process.stderr:
                line = raw.decode(errors="replace").strip()
                if not line:
                    continue
                tail = (tail + [line])[-5:]
                progress = parse_progress(line)
                if progress is not None:
                    on_progress(progress)
        finally:
            if process.returncode is None and not process.stderr.at_eof():
                process.kill()
                await process.wait()
        code = await process.wait()
        output = output_base.with_name(f"{output_base.name}.{self._extension}")
        if code != 0 or not output.exists():
            detail = " | ".join(line for line in tail if not _SEGMENT.search(line))
            raise DownloadError(f"svtplay-dl failed (exit {code}): {detail}")
        return output
