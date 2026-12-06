"""The TV app's state per profile, kept as given with a revision number: a save
based on an older revision is refused with the current state, for the app to
merge and save again."""

import logging
import os
import re
from pathlib import Path
from typing import Any

from pydantic import BaseModel

log = logging.getLogger(__name__)

_PROFILE_ID = re.compile(r"[a-z0-9-]{1,32}")
MAX_STATE_BYTES = 2_000_000


class ProfileState(BaseModel):
    revision: int
    """0 until the profile is first saved."""
    state: dict[str, Any] | None


class ProfileConflict(Exception):
    def __init__(self, current: ProfileState) -> None:
        super().__init__(f"profile is at revision {current.revision}")
        self.current = current


class StateTooLarge(ValueError):
    pass


class ProfileStore:
    def __init__(self, directory: Path) -> None:
        self._dir = directory
        self._revisions: dict[str, tuple[int, int]] = {}
        """Per profile, the file's change time and its revision."""

    def _path(self, profile: str) -> Path:
        if not _PROFILE_ID.fullmatch(profile):
            raise ValueError(f"invalid profile name: {profile!r}")
        return self._dir / f"{profile}.json"

    def load(self, profile: str) -> ProfileState:
        path = self._path(profile)
        if not path.exists():
            return ProfileState(revision=0, state=None)
        try:
            return ProfileState.model_validate_json(path.read_text(encoding="utf-8"))
        except ValueError as e:
            # Starting over lets the devices save their copies again.
            log.warning("profile %s is unreadable, starting it over: %s", profile, e)
            return ProfileState(revision=0, state=None)

    def revision(self, profile: str) -> int:
        """Without reading the file again while it is unchanged."""
        path = self._path(profile)
        if not path.exists():
            return 0
        changed = path.stat().st_mtime_ns
        known = self._revisions.get(profile)
        if known and known[0] == changed:
            return known[1]
        revision = self.load(profile).revision
        self._revisions[profile] = (changed, revision)
        return revision

    def save(self, profile: str, base: int, state: dict[str, Any]) -> ProfileState:
        """Raises ProfileConflict unless `base` is the revision saved now."""
        current = self.load(profile)
        if base != current.revision:
            raise ProfileConflict(current)
        saved = ProfileState(revision=current.revision + 1, state=state)
        text = saved.model_dump_json()
        if len(text.encode("utf-8")) > MAX_STATE_BYTES:
            raise StateTooLarge(f"profile state is over {MAX_STATE_BYTES} bytes")
        path = self._path(profile)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(path)
        return saved
