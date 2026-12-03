# tv-app

Watch SVT Play with subtitles in a language you can read. SVT publishes Swedish subtitles as text; this project translates them with an LLM and shows them with the video.

It has two ways to watch, sharing one backend that runs on a Raspberry Pi:

1. **Download for Plex** – paste an svtplay.se link on your phone; the Pi downloads the episode with Swedish and translated subtitle files into a folder that Plex serves to the TV.
2. **TV app** – a Samsung (Tizen) app for browsing SVT Play that streams straight from SVT and overlays translated subtitles fetched from the Pi. *(See `tv/`.)*

Copy-protected (DRM) titles can't be downloaded or played by either; they are marked as such. In practice these are mostly bought-in foreign films, which are usually in English anyway.

## Layout

| Path | What |
|---|---|
| `server/` | Python backend (`svtsubs`): SVT client, subtitle translation, download queue, HTTP API and the download page |
| `deploy/` | Docker Compose for the Pi: the backend plus Plex |
| `tv/` | The Samsung TV app |

### Backend components

| Module | Responsibility |
|---|---|
| `svt/` | Reads SVT Play's catalogue (GraphQL) and video API into plain models; knows nothing about translation |
| `subtitles/` | WebVTT parsing, SRT/WebVTT output |
| `translation/` | `Translator` interface, the batch pipeline, and two backends: Anthropic and any OpenAI-compatible API (OpenRouter, Ollama, …) |
| `subtitle_service.py` | Fetches, translates and caches subtitles per video and language; reports progress while running |
| `downloads/` | Download queue, `svtplay-dl` wrapper and the Plex folder layout |
| `web/` | FastAPI app: the API under `/api` and the download page at `/downloads/` |

## Running on the Raspberry Pi

Needs a 64-bit Raspberry Pi OS with Docker, and ideally a USB SSD for the media.

The backend is all the TV app needs. Plex is optional: start it only if you also want the download route.

```sh
git clone https://github.com/Sebastian-0/tv-app.git
cd tv-app/deploy
cp .env.example .env        # fill in MEDIA_DIR and an API key
mkdir -p data "$(grep ^MEDIA_DIR .env | cut -d= -f2)"
docker compose up -d --build
```

Check it's up at `http://<pi-address>:8000/`.

### Download route (optional, with Plex)

Set `PLEX_CLAIM` in `.env`, then:

```sh
mkdir -p plex-config
docker compose --profile plex up -d
```

- **Download page:** `http://<pi-address>:8000/` on your phone. Paste a link from the SVT Play app's Share button, pick episodes and a language, press Download. Tip: add the page to your home screen.
- **Plex:** open `http://<pi-address>:32400/web`, sign in, and add a library of type *Other Videos* (or *TV Shows*) pointing at `/media/tv`, and one for `/media/movies`. On the TV, install Plex from the Samsung app store and pick the subtitle language in the player.

Downloaded files look like:

```
tv/Bron/Season 01/Bron - S01E01 - Avsnitt 1.mkv
tv/Bron/Season 01/Bron - S01E01 - Avsnitt 1.sv.srt
tv/Bron/Season 01/Bron - S01E01 - Avsnitt 1.en.srt
```

Delete old episodes from the media folder by hand when space runs low; an hour of video is about 1–3 GB.

### Translation backends and cost

Set in `deploy/.env`:

- **Anthropic** (default): `ANTHROPIC_API_KEY` from console.anthropic.com. The default model is `claude-opus-5-5`; `claude-haiku-5-5` is much cheaper and usually good enough for subtitles (`SVTSUBS_ANTHROPIC_MODEL`).
- **OpenRouter or another OpenAI-compatible API:** `SVTSUBS_TRANSLATOR=openai`, plus `SVTSUBS_OPENAI_API_KEY` and `SVTSUBS_OPENAI_MODEL`. `SVTSUBS_OPENAI_BASE_URL` points elsewhere, e.g. a local Ollama at `http://host:11434/v1`.

An hour of TV is roughly 600–900 subtitle lines. Each video and language is translated once and cached in `deploy/data/subtitles`, so rewatching or downloading again costs nothing.

When SVT offers both, the subtitles that cover all speech ("Svenska (allt tal)") are used rather than the ones that only translate foreign speech, since a non-Swedish speaker needs all of it.

## Development

```sh
cd server
python3 -m venv venv && . venv/bin/activate
pip install -e '.[dev]'
pytest                 # offline tests against recorded SVT responses
pytest -m live         # also checks the real SVT API still looks the same
mypy && black --check src tests
SVTSUBS_TRANSLATOR=anthropic svtsubs --port 8000
```
