import pytest

from svtsubs.subtitles import Cue, parse_webvtt, to_srt, to_webvtt
from svtsubs.subtitles.webvtt import WebVttError, format_timestamp, parse_timestamp
from tests.conftest import load_text


def test_parses_svt_style_file_dropping_styles_and_markup() -> None:
    cues = parse_webvtt(load_text("sample_closed.vtt"))

    assert len(cues) > 400
    assert cues == sorted(cues, key=lambda c: c.start_ms)
    assert all("<" not in c.text and "::cue" not in c.text for c in cues)
    assert all(c.end_ms > c.start_ms for c in cues)


def test_keeps_line_breaks_and_strips_tags() -> None:
    source = (
        "WEBVTT\n\nSTYLE\n::cue { color: red; }\n\n"
        "id-1\n00:00:01.000 --> 00:00:02.500 align:left position:22%\n"
        "<c.urfjarran><i>Hej</i></c> &amp; välkommen\nandra raden\n\n"
        "NOTE ignored\n\n"
        "00:01:00.000 --> 00:01:01.000\n<c.ljud></c>\n"
    )

    assert parse_webvtt(source) == [Cue(1000, 2500, "Hej & välkommen\nandra raden")]


def test_handles_bom_crlf_and_short_timestamps() -> None:
    source = "﻿WEBVTT\r\n\r\n00:05.000 --> 00:06.000\r\nKort\r\n"

    assert parse_webvtt(source) == [Cue(5000, 6000, "Kort")]


def test_rejects_non_webvtt() -> None:
    with pytest.raises(WebVttError):
        parse_webvtt("1\n00:00:01,000 --> 00:00:02,000\nhi\n")


@pytest.mark.parametrize(
    ("text", "ms"),
    [("00:00:00.000", 0), ("01:02:03.004", 3_723_004), ("02:03.004", 123_004)],
)
def test_timestamp_round_trip(text: str, ms: int) -> None:
    assert parse_timestamp(text) == ms
    assert parse_timestamp(format_timestamp(ms)) == ms


def test_srt_output() -> None:
    cues = [Cue(1000, 2000, "One"), Cue(3_600_000, 3_600_500, "Two\nlines")]

    assert to_srt(cues) == (
        "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n"
        "2\n01:00:00,000 --> 01:00:00,500\nTwo\nlines\n"
    )


def test_webvtt_round_trip() -> None:
    cues = [Cue(1000, 2000, "One"), Cue(2500, 4000, "Två\nrader")]

    assert parse_webvtt(to_webvtt(cues)) == cues
