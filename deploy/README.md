# Running the server

The server reads SVT Play's catalogue, translates subtitles and keeps the translations. It also serves the TV app to browsers, and stores the watch history so it survives reinstalling the app on the TV.

It runs in Docker on any always-on computer on your home network: a Raspberry Pi 4 or 5 with 64-bit Raspberry Pi OS, a NAS, a home server, or any other computer that runs Docker. It needs little power, since the translation itself happens at the translation service.

## Install

```sh
git clone https://github.com/Sebastian-0/svtolk.git
cd svtolk/deploy
cp .env.example .env        # fill in an API key
mkdir -p data
docker compose up -d --build
```

Check that it's up at `http://<server-address>:8000/`, or at the port you set as `SVTSUBS_PORT` in `.env` if 8000 is taken. Then try the app in a browser at `http://<server-address>:8000/tv/`: the arrow keys, Enter and Escape act as the remote. To install it on the TV, see [`../tv/README.md`](../tv/README.md).

Give the server a fixed IP address in your router, since the TV app connects to it by address.

## Translation services and cost

Set in `.env`:

- **Anthropic** (default): `ANTHROPIC_API_KEY` from console.anthropic.com. The default model is `claude-opus-5-5`; `claude-haiku-5-5` is much cheaper and usually good enough for subtitles (`SVTSUBS_ANTHROPIC_MODEL`).
- **OpenRouter or another OpenAI-compatible API:** `SVTSUBS_TRANSLATOR=openai`, plus `SVTSUBS_OPENAI_API_KEY` and `SVTSUBS_OPENAI_MODEL`. `SVTSUBS_OPENAI_BASE_URL` points elsewhere, e.g. a local Ollama at `http://host:11434/v1`.

An hour of TV is roughly 600–900 subtitle lines. Each video and language is translated once and kept in `data/subtitles`, so rewatching costs nothing.

When the TV app's menus are in any language but Swedish, it also has SVT's row headings, descriptions and show pages translated, a screen at a time as you browse. Each text is translated once and kept in `data/catalog`. The first visit to the start page sends roughly 800 short texts; after that only new programmes cost anything. This uses a cheaper model, `claude-haiku-5-5` by default with Anthropic, or your OpenAI-compatible model; set `SVTSUBS_CATALOG_MODEL` to change it.

When SVT offers both, the subtitles that cover all speech ("Svenska (allt tal)") are used rather than the ones that only translate foreign speech, since a non-Swedish speaker needs all of it.

## What's kept in `data/`

| Folder | What |
|---|---|
| `subtitles/` | Translated subtitles, per video and language |
| `catalog/` | Translated row headings and descriptions |
| `thumbnails/` | Pictures made for the Text-TV look |
| `profiles/` | The TV app's watch history, Watch later list and settings |

The app keeps its history on the server as well as on the TV, since reinstalling the app clears what it saved on the TV. There is one shared profile for now, so everyone using the app on your network shares a history.

## Updating

```sh
cd svtolk
git pull
cd deploy
docker compose up -d --build
```

Use `up -d --build` rather than `docker compose restart`: restart reuses the old image and doesn't reload `.env`. If the branch you run was rewritten on GitHub, `git pull` refuses; `git fetch origin && git reset --hard origin/<branch>` instead (it discards local changes to tracked files; `.env` and `data/` are untracked and kept).

Server updates reach the TV app straight away. Changes to the TV app itself need a reinstall on the TV; see [Updating the app](../tv/README.md#updating-the-app).
