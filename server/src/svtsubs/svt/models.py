from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, ConfigDict


class _Frozen(BaseModel):
    model_config = ConfigDict(frozen=True)


class ItemKind(StrEnum):
    SHOW = "show"
    EPISODE = "episode"
    MOVIE = "movie"
    CLIP = "clip"


class Item(_Frozen):
    kind: ItemKind
    id: str
    video_id: str | None
    """Only set for playable items (episodes, movies, clips)."""
    title: str
    subtitle: str
    description: str
    image_url: str | None
    drm: bool
    path: str
    """svtplay.se path, used to fetch the item's details page."""
    duration_s: int | None = None
    season: int | None = None
    episode: int | None = None
    show_title: str | None = None
    show_path: str | None = None
    """Episodes only: the svtplay.se path of the episode's show."""
    show_id: str | None = None
    """Episodes only: SVT's id for the episode's show, which stays when the show is renamed."""
    available_from: datetime | None = None
    """Only set while the item hasn't aired yet; it can't be played before then."""
    credits_at: int | None = None
    """Episodes only: the second the end credits start."""
    intro_start: int | None = None
    """Episodes only, when SVT marks one: the second the intro starts."""
    intro_end: int | None = None
    """Episodes only, when SVT marks one: the second the intro ends."""
    episode_count: int | None = None
    """Only for shows: how many episodes can be watched now."""
    next_episode_at: datetime | None = None
    """Only for shows with a new episode on the way."""


class Row(_Frozen):
    name: str
    items: list[Item]


class Category(_Frozen):
    id: str
    name: str
    image_url: str | None


class Season(_Frozen):
    name: str
    episodes: list[Item]


class Details(_Frozen):
    item: Item
    seasons: list[Season]
    """Empty for movies, episodes and clips."""
    kicker: str = ""
    """Type and year above the title, e.g. "Brittisk dramaserie · 2008"."""


class SubtitleTrack(_Frozen):
    url: str
    kind: str
    language: str


class VideoInfo(_Frozen):
    video_id: str
    title: str
    episode_title: str
    drm: bool
    live: bool
    duration_s: int
    stream_url: str | None
    subtitles: list[SubtitleTrack]

    def best_subtitle(self) -> SubtitleTrack | None:
        """Prefers the track that covers all speech over the one for foreign speech only."""
        swedish = [s for s in self.subtitles if s.language == "sv"]
        for kind in ("caption-sdh", "subtitle"):
            for track in swedish:
                if track.kind == kind:
                    return track
        return swedish[0] if swedish else None
