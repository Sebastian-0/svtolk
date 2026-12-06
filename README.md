# tv-app

Watch SVT Play with subtitles in a language you can read. SVT publishes Swedish subtitles as text; this project translates them with an LLM and shows them with the video.

This is an independent hobby project, not affiliated with or endorsed by SVT.

It has two parts:

1. **Backend** – runs on a Raspberry Pi; reads SVT Play's catalogue, translates subtitles and caches them.
2. **TV app** – a Samsung (Tizen) app for browsing SVT Play (start page, categories, search) that streams straight from SVT and overlays translated subtitles fetched from the Pi. See [`tv/README.md`](tv/README.md) for installing it on the TV.

Copy-protected (DRM) titles can't be played; they are marked as such. In practice these are mostly bought-in foreign films, which are usually in English anyway.

## Layout

| Path | What |
|---|---|
| `server/` | Python backend (`svtsubs`): SVT client, subtitle translation and the HTTP API |
| `deploy/` | Docker Compose for the Pi |
| `tv/` | The Samsung TV app (TypeScript, no framework) |

### Backend components

| Module | Responsibility |
|---|---|
| `svt/` | Reads SVT Play's catalogue (GraphQL) and video API into plain models; knows nothing about translation |
| `subtitles/` | WebVTT parsing and output |
| `translation/` | `Translator` interface, the batch pipeline, and two backends: Anthropic and any OpenAI-compatible API (OpenRouter, Ollama, …) |
| `subtitle_service.py` | Fetches, translates and caches subtitles per video and language; reports progress while running |
| `web/` | FastAPI app: the API under `/api` |

## Running on the Raspberry Pi

Needs a 64-bit Raspberry Pi OS with Docker.

```sh
git clone https://github.com/Sebastian-0/tv-app.git
cd tv-app/deploy
cp .env.example .env        # fill in an API key
mkdir -p data
docker compose up -d --build
```

Check it's up at `http://<pi-address>:8000/` (or the port you set as `SVTSUBS_PORT` in `.env`, if 8000 is taken). Then try the TV app in a browser at `http://<pi-address>:8000/tv/` (arrow keys, Enter and Escape act as the remote), and install it on the TV with [`tv/README.md`](tv/README.md).

### Updating

```sh
cd tv-app
git pull
cd deploy
docker compose up -d --build
```

Use `up -d --build` rather than `docker compose restart`: restart reuses the old image and doesn't reload `.env`. If the branch you run was rewritten on GitHub, `git pull` refuses; `git fetch origin && git reset --hard origin/<branch>` instead (it discards local changes to tracked files; `deploy/.env` and `deploy/data` are untracked and kept).

### Translation backends and cost

Set in `deploy/.env`:

- **Anthropic** (default): `ANTHROPIC_API_KEY` from console.anthropic.com. The default model is `claude-opus-5-5`; `claude-haiku-5-5` is much cheaper and usually good enough for subtitles (`SVTSUBS_ANTHROPIC_MODEL`).
- **OpenRouter or another OpenAI-compatible API:** `SVTSUBS_TRANSLATOR=openai`, plus `SVTSUBS_OPENAI_API_KEY` and `SVTSUBS_OPENAI_MODEL`. `SVTSUBS_OPENAI_BASE_URL` points elsewhere, e.g. a local Ollama at `http://host:11434/v1`. `SVTSUBS_OPENAI_REASONING_EFFORT` (`none`, `low`, `medium` or `high`) is sent as OpenRouter's reasoning effort; left empty, the model uses its default, which thinks more than subtitles need.

An hour of TV is roughly 600–900 subtitle lines. Each video and language is translated once and cached in `deploy/data/subtitles`, so rewatching costs nothing.

Each series also gets a glossary per language, kept in `deploy/data/glossaries`: before an episode is translated, the model reads all of its subtitles and notes how the series' names and recurring words should be translated (for example *tomte → Santa*), extending what earlier episodes noted. Every batch of every episode follows it, so terms stay the same throughout. This costs one extra request per new episode, reading its subtitles once more (each episode contributes once, also when translated again), so a new episode costs up to about twice what it did. The first subtitles don't wait for it: early batches use the glossary so far and later ones pick up the update. Episodes translated before a glossary existed keep their old wording; *Translate again* in the TV app's subtitle menu redoes the current episode.

When the TV app's menus are in English or Chinese, it also has SVT's row headings, descriptions and show pages translated, a screen at a time as you browse. Each text is translated once and kept in `deploy/data/catalog`. The first visit to the start page sends roughly 800 short texts; after that only new programmes cost anything. This uses a cheaper model, `claude-haiku-5-5` by default with Anthropic, or your OpenAI-compatible model; set `SVTSUBS_CATALOG_MODEL` to change it.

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

## License

MIT, see [`LICENSE`](LICENSE). Bundled third-party files, such as the TV app's fonts, keep their own licenses, which are noted next to them.
