"""Turns SVT's thumbnails into coarse block mosaics for the TV app's Text-TV look.

The TV can't do this itself: SVT's image server doesn't allow other sites to
read image pixels, so the Pi fetches, converts and caches them.
"""

import asyncio
import hashlib
import io
from enum import StrEnum
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageEnhance, ImageOps, UnidentifiedImageError

from svtsubs.svt import SvtClient, SvtError

ALLOWED_HOST = "www.svtstatic.se"
PIXEL_GRID = (48, 27)
TELETEXT_GRID = (32, 18)
PIXEL_SATURATION = 2.0
FILTER_VERSION = 2

TELETEXT_COLOURS = [
    (0, 0, 0),
    (255, 0, 0),
    (0, 255, 0),
    (255, 255, 0),
    (0, 0, 255),
    (255, 0, 255),
    (0, 255, 255),
    (255, 255, 255),
]


class ThumbnailStyle(StrEnum):
    PIXEL = "pixel"
    """Big blocks in a reduced set of the picture's own colours, made more vivid."""
    TELETEXT = "teletext"
    """Bigger blocks in only the eight teletext colours."""


def _palette_image() -> Image.Image:
    palette = Image.new("P", (1, 1))
    flat = [channel for colour in TELETEXT_COLOURS for channel in colour]
    palette.putpalette(flat + flat[:3] * (256 - len(TELETEXT_COLOURS)))
    return palette


_PALETTE = _palette_image()


def blockify(data: bytes, style: ThumbnailStyle) -> bytes:
    """Returns a tiny PNG, one pixel per block; the app scales it up with hard edges."""
    with Image.open(io.BytesIO(data)) as source:
        image = source.convert("RGB")
    if style is ThumbnailStyle.TELETEXT:
        # Dithering turns dark pictures into coloured noise; stretching the
        # contrast and saturation first keeps shapes recognisable without it.
        image = image.resize(TELETEXT_GRID, Image.Resampling.BOX)
        image = ImageOps.autocontrast(image, cutoff=2)
        image = ImageEnhance.Brightness(image).enhance(1.2)
        image = ImageEnhance.Color(image).enhance(2.5)
        image = image.quantize(palette=_PALETTE, dither=Image.Dither.NONE)
    else:
        image = image.resize(PIXEL_GRID, Image.Resampling.BOX)
        image = ImageEnhance.Color(image).enhance(PIXEL_SATURATION)
        image = image.quantize(colors=24, dither=Image.Dither.NONE)
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    return out.getvalue()


def validate_source(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != ALLOWED_HOST:
        raise ValueError(f"thumbnails only come from https://{ALLOWED_HOST}")
    return url


class ThumbnailService:
    def __init__(self, svt: SvtClient, cache_dir: Path) -> None:
        self._svt = svt
        self._cache_dir = cache_dir

    async def get(self, url: str, style: ThumbnailStyle) -> bytes:
        validate_source(url)
        key = hashlib.sha256(f"{FILTER_VERSION}:{style}:{url}".encode()).hexdigest()
        path = self._cache_dir / key[:2] / f"{key}.png"
        if path.exists():
            return path.read_bytes()
        original = await self._svt.fetch_bytes(url, follow_redirects=False)
        try:
            png = await asyncio.to_thread(blockify, original, style)
        except (UnidentifiedImageError, Image.DecompressionBombError) as e:
            raise SvtError(f"SVT sent something that isn't a usable image: {e}") from e
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(png)
        tmp.replace(path)
        return png
