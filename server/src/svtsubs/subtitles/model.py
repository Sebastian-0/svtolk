from dataclasses import dataclass


@dataclass(frozen=True)
class Cue:
    start_ms: int
    end_ms: int
    text: str
    """Plain text; lines separated by newlines, no markup."""
