# Server (`svtsubs`)

The Python backend: an SVT Play client, the subtitle translation pipeline and the HTTP API the TV app uses. To run it, see [`../deploy/README.md`](../deploy/README.md).

## Development

```sh
python3 -m venv venv && . venv/bin/activate
pip install -e '.[dev]'
pytest                 # offline tests against recorded SVT responses
pytest -m live         # also checks the real SVT API still looks the same
mypy && black --check src tests
SVTSUBS_TRANSLATOR=anthropic svtsubs --port 8000
```

## Components

| Module | Responsibility |
|---|---|
| `svt/` | Reads SVT Play's catalogue (GraphQL) and video API into plain models; knows nothing about translation |
| `subtitles/` | WebVTT parsing and output |
| `translation/` | `Translator` interface, the batch pipeline, and two backends: Anthropic and any OpenAI-compatible API (OpenRouter, Ollama, …) |
| `subtitle_service.py` | Fetches, translates and caches subtitles per video and language; reports progress while running |
| `catalog_text.py` | Translates SVT's row headings and descriptions for the app's menus, and keeps them |
| `thumbnails.py` | Makes the mosaic pictures for the Text-TV look |
| `profiles.py` | Keeps each profile's TV app state (watch history, settings) |
| `web/` | FastAPI app: the API under `/api` |
