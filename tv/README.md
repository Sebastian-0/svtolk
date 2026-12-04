# SVT Subtitles – Samsung TV app

Browse SVT Play on the TV (start page, categories, search, show pages) and watch with subtitles in another language. Video streams straight from SVT; the translated subtitles come from the Raspberry Pi backend in `../server`, which translates each episode once and caches it.

Copy-protected (DRM) titles are greyed out with a red **DRM** badge and can't be played.

## Looks

Settings → Look switches the whole app's style:

- **SVTolk (Text-TV)**, the default: styled after SVT's teletext service, with page numbers, the eight teletext colours, the remote's colour keys and a pixel font. Its thumbnails can be **Pixel** (chunky, vivid and recognisable; the default), **Text-TV** mosaics or **Original**. The Pi makes the mosaics, since SVT's image server doesn't let the TV read image pixels.
- **Classic**: a plain streaming-app look.

## Menu language

Settings → Menu language sets the language of the app's own text: menus, messages and dates. It can be English, Svenska or 简体中文, and is set separately from the subtitle language; it starts out in English. SVT's titles and descriptions stay as SVT wrote them. Chinese is drawn with a bundled pixel font (GNU Unifont), so it looks the same on every TV.

## When translation fails

The video pauses and a dialog says what went wrong, how far the translation got (those subtitles keep showing), and offers *Try again*, *Show Swedish* or *Change language*. Temporary problems, like an overloaded translation service, retry by themselves after 15 seconds, twice at most. A wrong API key or model, or an account out of credit, waits for you to fix it on the Pi. Trying again picks up where the translation stopped.

## Remote control

| Key | Browsing | Playing |
|---|---|---|
| Arrows | Move | Left/Right: seek 10 s |
| OK | Open / play | Play/pause |
| Back | Previous screen | Stop |
| Rewind / Fast-forward | | Seek 30 s |
| Yellow | | Subtitles on/off |

The first episode you open starts translating on the Pi. Lines appear as soon as their part is translated (usually the first minutes within seconds), and the top-right corner shows progress.

## Try it in a browser first

The Pi serves this app at `http://<pi-address>:8000/tv/`. Use the arrow keys, Enter and Escape as the remote, Space to pause and S to turn subtitles on or off.

## Install on the TV

This is a one-time setup on a computer on the same network as the TV. The app needs Tizen 7 or newer (Samsung 2023 models onwards). The steps follow Samsung's sideloading procedure.

1. **Developer Mode on the TV:** open *Apps*, press `1 2 3 4 5` on the remote, switch Developer Mode on, enter your computer's IP address, then restart the TV (hold the power button until it reboots).
2. **Tizen Studio:** install it with the *TV Extensions* and the *Samsung Certificate Extension* (Package Manager → Extension SDK).
3. **Certificate:** in Tizen Studio's Certificate Manager, create a *Samsung* certificate profile (needs a free Samsung account). When it asks for device IDs, connect to the TV first (Device Manager → Remote Device Manager → add the TV's IP) so the TV's DUID gets included. Note the profile name.
4. **Install:**

   ```sh
   cd tv
   ./scripts/install-on-tv.sh <tv-ip> <profile-name>
   ```

   The script builds the app, signs it, and installs it. If Tizen Studio lives somewhere other than `~/tizen-studio`, set `TIZEN_CLI` and `SDB`.

5. On the TV, open **SVT Subtitles** from Apps. On first start it asks for the Pi's address (for example `192.168.1.20`; port 8000 is assumed, so add yours if you changed it, as in `192.168.1.20:8765`) and the subtitle language. You can change both later under Settings.

Developer Mode installs stay installed, but the certificate expires after a while, after which you rerun step 4.

## Development

```sh
npm install
npm test           # unit tests (vitest, jsdom)
npm run typecheck
npm run build      # writes dist/
```

### Structure

| Path | Responsibility |
|---|---|
| `src/api/` | Typed client for the Pi's HTTP API |
| `src/subtitles/` | `CueTrack` (which line is on screen at a time) and `SubtitleLoader` (starts translation and polls for progress) |
| `src/player/` | `PlayerView` (controls, overlay), `stream.ts` (hls.js), the subtitle menu, translation progress and the error dialog |
| `src/looks/` | The swappable looks: `Look` interface, Classic and SVTolk, and the registry |
| `src/nav/focus.ts` | Remote-control focus over rows of cards |
| `src/ui/` | Router (screen stack and Back), cards, the row browser |
| `src/views/` | Home, categories, show page, search and settings screens |
| `static/` | Page, stylesheets (`styles.css` for Classic and shared layout, `svtolk.css` scoped to `.look-svtolk`) and the bundled font |
| `tizen/` | `config.xml` and icon for the TV package |
