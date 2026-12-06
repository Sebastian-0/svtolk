from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    code: str
    name: str
    native_name: str


LANGUAGES: dict[str, Language] = {
    lang.code: lang
    for lang in [
        Language("en", "English", "English"),
        Language("zh-Hans", "Chinese", "简体中文"),
        Language("es", "Spanish", "Español"),
        Language("de", "German", "Deutsch"),
        Language("fr", "French", "Français"),
        Language("ar", "Arabic", "العربية"),
        Language("fa", "Persian", "فارسی"),
        Language("uk", "Ukrainian", "Українська"),
        Language("pl", "Polish", "Polski"),
        Language("ja", "Japanese", "日本語"),
    ]
}


class UnknownLanguageError(ValueError):
    pass


def get_language(code: str) -> Language:
    try:
        return LANGUAGES[code]
    except KeyError:
        raise UnknownLanguageError(f"unsupported language: {code}") from None
