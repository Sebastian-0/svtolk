from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    code: str
    name: str
    native_name: str
    file_suffix: str
    """Language tag used in subtitle file names, e.g. `Episode.en.srt`."""


LANGUAGES: dict[str, Language] = {
    lang.code: lang
    for lang in [
        Language("en", "English", "English", "en"),
        Language("zh-Hans", "Chinese (Simplified)", "简体中文", "zh"),
        Language("zh-Hant", "Chinese (Traditional)", "繁體中文", "zh-TW"),
        Language("es", "Spanish", "Español", "es"),
        Language("de", "German", "Deutsch", "de"),
        Language("fr", "French", "Français", "fr"),
        Language("ar", "Arabic", "العربية", "ar"),
        Language("fa", "Persian", "فارسی", "fa"),
        Language("uk", "Ukrainian", "Українська", "uk"),
        Language("pl", "Polish", "Polski", "pl"),
        Language("ja", "Japanese", "日本語", "ja"),
    ]
}


class UnknownLanguageError(ValueError):
    pass


def get_language(code: str) -> Language:
    try:
        return LANGUAGES[code]
    except KeyError:
        raise UnknownLanguageError(f"unsupported language: {code}") from None
