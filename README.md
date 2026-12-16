# SVTolk

Watch SVT Play on your TV with subtitles in a language you can read.

SVT publishes Swedish subtitles for most of its programmes. SVTolk translates them with an LLM, such as Claude, and shows them with the video.

![An SVT drama playing with English subtitles](docs/images/player.jpg)

This is an independent hobby project, not affiliated with or endorsed by SVT.

## What you get

- **SVT Play's start page, categories, search and show pages**, browsed with the TV remote.
- **Subtitles in English, Chinese, Spanish, German, French, Arabic, Persian, Ukrainian, Polish or Japanese.** The first minutes of an episode are ready within seconds, and the rest is translated while you watch.
- **Menus in English, Swedish, Chinese, Spanish, German, French, Polish or Ukrainian.** In any language but Swedish, SVT's row headings and programme descriptions are translated too.
- **Recently watched, resume where you stopped, and a Watch later list.** These are shared between your TVs, browsers and phones.
- **Two looks:** a plain streaming-app look, or one styled after SVT's Text-TV.

| Start page | Text-TV look |
|---|---|
| ![The start page with Recently watched](docs/images/start-page.jpg) | ![The Text-TV look](docs/images/text-tv.jpg) |

Copy-protected (DRM) titles can't be played and are marked as such. In practice these are mostly bought-in foreign films and series, which are usually in English anyway.

## How it works

There are two parts:

1. **A server** on any always-on computer at home, such as a Raspberry Pi, a NAS or an old laptop. It reads SVT Play's catalogue, sends the subtitles to the translation service, and keeps every translation, so each episode is translated only once.
2. **The TV app.** It streams video straight from SVT and shows the subtitles it gets from the server.

The app runs on **Samsung TVs** (Tizen, 2023 models onwards) and on **Android TV and Google TV** (Android 6 or newer, such as Philips, Sony and TCL TVs, the Chromecast with Google TV and the Nvidia Shield). It also works in any browser on your network, including on a phone.

For translation you need an API key from [Anthropic](https://console.anthropic.com), [OpenRouter](https://openrouter.ai) or another OpenAI-compatible service, or a local [Ollama](https://ollama.com). A cheap model such as Claude Haiku is usually good enough, and since each episode is translated once, rewatching costs nothing.

## Getting started

1. **Start the server.** With Docker installed:

   ```sh
   git clone https://github.com/Sebastian-0/svtolk.git
   cd svtolk/deploy
   cp .env.example .env        # add your API key
   mkdir -p data
   docker compose up -d --build
   ```

   Then open `http://<server-address>:8000/tv/` in a browser to try the app. The arrow keys, Enter and Escape work as the remote. [`deploy/README.md`](deploy/README.md) covers the settings, translation services, costs and updating.

2. **Install the app on your TV:**
   - **Android TV or Google TV:** download it on the TV from this project's releases, with [`android/README.md`](android/README.md). Takes a few minutes.
   - **Samsung:** follow [`tv/README.md`](tv/README.md). This is the fiddly part: the TV needs Developer Mode, and the app must be signed with your own (free) Samsung certificate.

## Development

- Server: [`server/README.md`](server/README.md)
- TV app: [`tv/README.md#development`](tv/README.md#development)
- Android TV app: [`android/README.md#building-it-yourself`](android/README.md#building-it-yourself)

## License

MIT, see [`LICENSE`](LICENSE). Bundled third-party files, such as the TV app's fonts, keep their own licenses, which are noted next to them.
