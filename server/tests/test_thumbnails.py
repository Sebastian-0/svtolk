import io
from pathlib import Path

import httpx
import pytest
from PIL import Image

from svtsubs.svt import SvtClient, SvtError
from svtsubs.thumbnails import (
    PIXEL_GRID,
    TELETEXT_GRID,
    TELETEXT_COLOURS,
    ThumbnailService,
    ThumbnailStyle,
    blockify,
    validate_source,
)

SRC = "https://www.svtstatic.se/image/custom/400/1/2"


def photo() -> bytes:
    image = Image.new("RGB", (400, 225))
    for x in range(400):
        for y in range(225):
            image.putpixel((x, y), (x * 255 // 400, y * 255 // 225, 120))
    out = io.BytesIO()
    image.save(out, format="JPEG")
    return out.getvalue()


def colours(png: bytes, grid: tuple[int, int]) -> set[tuple[int, int, int]]:
    with Image.open(io.BytesIO(png)) as image:
        assert image.size == grid
        rgb = image.convert("RGB")
        return {rgb.getpixel((x, y)) for x in range(grid[0]) for y in range(grid[1])}  # type: ignore[misc]


def test_teletext_uses_only_the_eight_colours() -> None:
    used = colours(blockify(photo(), ThumbnailStyle.TELETEXT), TELETEXT_GRID)

    assert used <= set(TELETEXT_COLOURS)
    assert len(used) >= 3


def test_pixel_keeps_real_colours_but_few_of_them() -> None:
    used = colours(blockify(photo(), ThumbnailStyle.PIXEL), PIXEL_GRID)

    assert not used <= set(TELETEXT_COLOURS)
    assert len(used) <= 24


def mean_saturation(pixels: set[tuple[int, int, int]]) -> float:
    return sum(max(rgb) - min(rgb) for rgb in pixels) / len(pixels)


def test_pixel_makes_colours_more_vivid() -> None:
    with Image.open(io.BytesIO(photo())) as source:
        plain = source.resize(PIXEL_GRID, Image.Resampling.BOX)
        buffer = io.BytesIO()
        plain.save(buffer, format="PNG")
    before = colours(buffer.getvalue(), PIXEL_GRID)
    after = colours(blockify(photo(), ThumbnailStyle.PIXEL), PIXEL_GRID)

    assert mean_saturation(after) > 1.3 * mean_saturation(before)


@pytest.mark.parametrize(
    "url",
    [
        "http://www.svtstatic.se/image/x",
        "https://evil.example/image/x",
        "https://www.svtstatic.se.evil.example/x",
        "file:///etc/passwd",
    ],
)
def test_only_svt_images_are_fetched(url: str) -> None:
    with pytest.raises(ValueError):
        validate_source(url)


async def test_service_fetches_once_then_serves_cache(tmp_path: Path) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(200, content=photo())

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        service = ThumbnailService(SvtClient(http), tmp_path)
        first = await service.get(SRC, ThumbnailStyle.TELETEXT)
        second = await service.get(SRC, ThumbnailStyle.TELETEXT)
        await service.get(SRC, ThumbnailStyle.PIXEL)

    assert first == second
    assert calls == [SRC, SRC]


async def test_service_reports_fetch_failures(tmp_path: Path) -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(404))
    async with httpx.AsyncClient(transport=transport) as http:
        service = ThumbnailService(SvtClient(http), tmp_path)
        with pytest.raises(SvtError):
            await service.get(SRC, ThumbnailStyle.PIXEL)


async def test_service_rejects_non_images_and_redirects(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/html"):
            return httpx.Response(200, text="<html>oops</html>")
        return httpx.Response(302, headers={"location": "http://10.0.0.1/secret"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, follow_redirects=True) as http:
        service = ThumbnailService(SvtClient(http), tmp_path)
        with pytest.raises(SvtError, match="usable image"):
            await service.get(SRC + "/html", ThumbnailStyle.PIXEL)
        with pytest.raises(SvtError):
            await service.get(SRC, ThumbnailStyle.PIXEL)
