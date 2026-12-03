from svtsubs.subtitles.model import Cue
from svtsubs.subtitles.webvtt import format_timestamp


def to_srt(cues: list[Cue]) -> str:
    blocks = []
    for index, cue in enumerate(cues, start=1):
        start = format_timestamp(cue.start_ms, separator=",")
        end = format_timestamp(cue.end_ms, separator=",")
        blocks.append(f"{index}\n{start} --> {end}\n{cue.text}\n")
    return "\n".join(blocks)
