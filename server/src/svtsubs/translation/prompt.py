"""The prompt and response format shared by every translation backend."""

import json
from collections.abc import Callable, Sequence
from typing import Any

from svtsubs.languages import Language
from svtsubs.translation.base import TranslationError

RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "translations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "text": {"type": "string"}},
                "required": ["id", "text"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["translations"],
    "additionalProperties": False,
}

_SCRIPT_NOTES = {
    "zh-Hans": " Use Simplified Chinese characters.",
}


PromptFor = Callable[[Language], str]
"""Builds the system prompt for a target language."""


def system_prompt(target: Language) -> str:
    return (
        f"You translate Swedish TV subtitles into {target.name}."
        f"{_SCRIPT_NOTES.get(target.code, '')}\n\n"
        "The viewer is watching the show and reads each subtitle while it is on screen, "
        "so keep translations natural and about as short as the original. Keep line "
        "breaks (\\n) where they fall naturally, at most two lines. Translate sound and "
        "music descriptions too. Keep names of people and places as they are.\n\n"
        "The input is a JSON object with `lines`, a list of {id, text}, and `context`, "
        "the subtitles just before them. Translate every entry in `lines` on its own: "
        "never merge, split, drop or reorder entries. `context` is for reference only; "
        "do not translate it. When there is a `glossary`, it lists how this series "
        "translates its names and recurring words; follow it every time, so the "
        "series reads the same from line to line and episode to episode.\n\n"
        'Reply with JSON only: {"translations": [{"id": <same id>, "text": "..."}]}, '
        "one entry per input id."
    )


def glossary_prompt(target: Language) -> str:
    return (
        f"You keep the translation glossary for a Swedish TV series being subtitled in "
        f"{target.name}.{_SCRIPT_NOTES.get(target.code, '')}\n\n"
        "The input is a JSON object with `lines`, holding one entry whose text is a "
        "JSON object with `series` (its title), `glossary` (the glossary so far, maybe "
        "empty) and `subtitles` (all of one episode's Swedish subtitles).\n\n"
        "Return the updated glossary: every entry already in it, unchanged, plus the "
        "names and recurring words in these subtitles that a translator could render in "
        "different ways, such as characters' names and titles, invented or culture-bound "
        "words (for example tomte, nisse, fika), nicknames and forms of address. Choose "
        "the rendering that fits the series as a whole. Leave out ordinary words with "
        "one obvious translation. One entry per line, as `Swedish → translation`; "
        "keep it to the words that matter, as the glossary grows with every episode.\n\n"
        'Reply with JSON only: {"translations": [{"id": 1, "text": "<the glossary>"}]}.'
    )


CATALOGUE_PROMPT_VERSION = 2
"""Raise when the catalogue prompt changes what the model leaves untranslated."""


def catalogue_prompt(target: Language) -> str:
    return (
        f"You translate short texts from SVT Play, the Swedish public broadcaster's "
        f"streaming service, into {target.name}."
        f"{_SCRIPT_NOTES.get(target.code, '')}\n\n"
        "The texts are programme and episode titles, row and category headings, genre "
        "labels and descriptions, shown on a TV menu. Translate them as a streaming "
        "service would show them: natural and concise. Translate programme and episode "
        "titles too, even when they are the show's name, so a viewer understands them "
        "(Din hjärna becomes Your Brain). Only names with nothing to translate stay as "
        "they are: brand names such as Rapport, Agenda or Bolibompa, and names of people "
        "and places. Text that is already in the target language, or in English "
        "when the target is English, stays exactly as it is. For films and series with "
        "an established title in the target language, use that title. Relative dates "
        "and times such as 'Igår 19:30' or 'Ikväll 18:00' are translated with the time "
        "kept.\n\n"
        "The input is a JSON object with `lines`, a list of {id, text}. `context` is "
        "always empty. Translate every entry on its own: never merge, split, drop or "
        "reorder entries.\n\n"
        'Reply with JSON only: {"translations": [{"id": <same id>, "text": "..."}]}, '
        "one entry per input id."
    )


def user_message(
    lines: Sequence[str], context: Sequence[str], glossary: str = ""
) -> str:
    payload: dict[str, Any] = {
        "context": list(context),
        "lines": [{"id": i, "text": text} for i, text in enumerate(lines, start=1)],
    }
    if glossary:
        payload["glossary"] = glossary
    return json.dumps(payload, ensure_ascii=False)


def parse_response(raw: str, expected: int) -> list[str]:
    text = raw.strip()
    if text.startswith("```"):
        text = text.strip("`").removeprefix("json").strip()
    try:
        data = json.loads(text)
        entries = data["translations"]
        by_id = {int(entry["id"]): str(entry["text"]) for entry in entries}
    except (ValueError, KeyError, TypeError) as e:
        raise TranslationError(f"malformed translation response: {e}") from e
    missing = [i for i in range(1, expected + 1) if i not in by_id]
    if missing:
        raise TranslationError(f"translation response is missing ids {missing[:5]}")
    return [by_id[i] for i in range(1, expected + 1)]
