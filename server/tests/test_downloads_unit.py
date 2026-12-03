import asyncio
import os
import sys
from pathlib import Path

import pytest

from svtsubs.downloads import library
from svtsubs.downloads.downloader import DownloadError, SvtplayDl, parse_progress
from svtsubs.languages import get_language
from svtsubs.svt import Item, ItemKind


def item(**overrides: object) -> Item:
    values: dict[str, object] = dict(
        kind=ItemKind.EPISODE,
        id="x1",
        video_id="v1",
        title="Avsnitt 3: Slutet?",
        subtitle="",
        description="",
        image_url=None,
        drm=False,
        path="/video/x1/a/b",
        season=2,
        episode=3,
        show_title="Bron/Broen",
    )
    values.update(overrides)
    return Item.model_validate(values)


def test_episode_layout(tmp_path: Path) -> None:
    base = library.media_base(tmp_path, item())

    assert (
        base
        == tmp_path / "tv/Bron Broen/Season 02/Bron Broen - S02E03 - Avsnitt 3 Slutet"
    )
    assert library.video_path(base).name.endswith("Slutet.mkv")
    assert library.subtitle_path(base, None).name.endswith("Slutet.sv.srt")
    assert library.subtitle_path(base, get_language("zh-Hant")).name.endswith(
        "Slutet.zh-TW.srt"
    )


def test_episode_without_numbers_and_movie(tmp_path: Path) -> None:
    assert (
        library.media_base(tmp_path, item(season=None))
        == tmp_path / "tv/Bron Broen/Bron Broen - Avsnitt 3 Slutet [x1]"
    )
    movie = item(
        kind=ItemKind.MOVIE,
        title="Die Hard",
        show_title=None,
        season=None,
        episode=None,
    )
    assert library.media_base(tmp_path, movie) == tmp_path / "movies/Die Hard/Die Hard"


@pytest.mark.parametrize(
    ("value", "expected"),
    [("a/b\\c:d", "a b c d"), ("...", "untitled"), ("  x  ", "x")],
)
def test_safe_name(value: str, expected: str) -> None:
    assert library.safe_name(value) == expected


@pytest.mark.parametrize(
    ("line", "progress"),
    [
        ("[05/20][====....] ETA: 0:00:10", 0.25),
        ("[20/20][========]", 1.0),
        ("INFO: Outfile: x", None),
    ],
)
def test_parse_progress(line: str, progress: float | None) -> None:
    assert parse_progress(line) == progress


def fake_tool(tmp_path: Path, script: str) -> str:
    tool = tmp_path / "fake-svtplay-dl"
    tool.write_text(f"#!{sys.executable}\nimport sys\n{script}\n")
    tool.chmod(0o755)
    return str(tool)


async def test_svtplay_dl_reports_progress_and_output(tmp_path: Path) -> None:
    script = (
        "out = sys.argv[sys.argv.index('--output') + 1]\n"
        "for i in range(1, 5): print(f'[{i:02d}/04][==]', file=sys.stderr)\n"
        "open(out + '.mkv', 'w').write('v')\n"
    )
    seen: list[float] = []

    result = await SvtplayDl(fake_tool(tmp_path, script)).download(
        "https://www.svtplay.se/video/x", tmp_path / "out/show", seen.append
    )

    assert result == tmp_path / "out/show.mkv"
    assert seen == [0.25, 0.5, 0.75, 1.0]


async def test_svtplay_dl_failure_includes_message(tmp_path: Path) -> None:
    script = "print('ERROR: Cant find any videos', file=sys.stderr)\nsys.exit(1)"

    with pytest.raises(DownloadError, match="Cant find any videos"):
        await SvtplayDl(fake_tool(tmp_path, script)).download(
            "u", tmp_path / "o", lambda p: None
        )


async def test_svtplay_dl_is_killed_when_cancelled(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    script = (
        "import os, time\n"
        f"open({str(pid_file)!r}, 'w').write(str(os.getpid()))\n"
        "print('[01/99][=]', file=sys.stderr, flush=True)\n"
        "time.sleep(60)\n"
    )
    started = asyncio.Event()
    task = asyncio.create_task(
        SvtplayDl(fake_tool(tmp_path, script)).download(
            "u", tmp_path / "o", lambda p: started.set()
        )
    )
    await asyncio.wait_for(started.wait(), 10)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    pid = int(pid_file.read_text())
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)
