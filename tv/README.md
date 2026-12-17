# SVTolk – Samsung TV app

The TV app for SVTolk: browse SVT Play with the remote and watch with subtitles in another language. Video streams straight from SVT; the translated subtitles come from the server in [`../deploy`](../deploy/README.md), which needs to be running first.

The app runs on Samsung TVs from 2023 onwards (Tizen 7 or newer). For Android TV and Google TV, see [`../android/README.md`](../android/README.md) instead.

**Try it in a browser first.** The server serves this app at `http://<server-address>:8000/tv/`. Use the arrow keys, Enter and Escape as the remote, Space to pause, S to turn subtitles on or off, and M for the item menu. It works on phones too.

## Install on the TV

The app is installed from a computer on the same network as the TV, with the **Tizen Extension for VS Code**, which has replaced Tizen Studio. The app needs Tizen 7 or newer (Samsung 2023 models onwards). These steps were done on Ubuntu with a 2023 QN85C.

Use IP addresses throughout, not names such as `mypc.local`: the TV's Developer Mode and the connection tools only accept IP addresses. It helps to give the computer a fixed IP in the router, since the TV only accepts connections from the address you enter in step 2.

### 1. Tools on the computer

- **Node.js 18 or newer** to build the app: `sudo apt install nodejs npm` (or nvm if your distribution's version is older).
- **VS Code** with the **Tizen Extension** (`tizen.vscode-tizen-csharp`), found by searching "Tizen Extension" in the Extensions view. It brings the baseline tools used below: Device Manager, Certificate Manager and the `sdb` connection tool. Samsung's separate **Tizen TV** extension isn't needed.

### 2. Developer Mode on the TV

1. Note the computer's IP address: `hostname -I` (use the one on the same network as the TV, usually `192.168.x.x`, not Docker's `172.17.x.x`).
2. On the TV, press **Home**, open **Apps**, and scroll **down** to **App Settings**. Open it.
3. Type **1 2 3 4 5** while App Settings is open. Typing it anywhere else, such as the Apps tab itself, is taken as a channel number. Without number buttons, press **123** on the remote for the on-screen number pad and type the digits quickly; a USB keyboard plugged into the TV also works.
4. In the **Developer mode configuration** box, switch Developer mode **On**, enter the computer's IP, and choose **OK**.
5. **Reboot the TV by holding the power button** until the Samsung logo appears. A short press only puts it in standby, which doesn't apply the change.
6. Open **Apps** again: "Develop Mode" is now shown at the top.

### 3. Connect to the TV

1. Find the TV's IP: Settings → General → Network → Network Status → IP Settings.
2. In VS Code, open the Tizen sidebar → **Baseline tools → Device Manager** → **Connect remote device**, and enter the TV's IP with port **26101**.

If it says "connection failed":

```sh
ping -c 3 <tv-ip>                 # fails: wrong IP, or the computer is on another network or a VPN
nc -vz <tv-ip> 26101              # refused: Developer Mode isn't on yet (redo the reboot in step 2.5)
hostname -I                       # must match the IP entered in Developer Mode; if not, redo step 2
```

### 4. Certificate (once)

In VS Code, open the **Certificate Manager** from the Tizen sidebar and create a new profile:

1. Profile type **Samsung** (not Tizen: a retail TV rejects apps signed with a Tizen profile), device type **TV**.
2. **Author certificate:** create a new author key. Pick a key file name, your name and a password.
3. **Distributor certificate:** the same password is fine. Privilege level **Public**. The **DUID** list should hold your TV's ID (14 characters, such as `U7C…`). The TV must be connected (step 3) while you do this. To confirm it is the TV's:

   ```sh
   SDB=$(find ~ -name sdb -type f -perm -u+x 2>/dev/null | head -1)
   "$SDB" shell 0 getduid
   ```

4. Sign in with a Samsung account when asked.

**Back up the certificate folder** (usually `~/SamsungCertificate/<profile-name>/`) and the password somewhere private, such as a password manager, not this repository. `author.p12` matters most: every later version of the app must be signed with the same author key, or the TV won't install it over the existing one. `distributor.p12` can be requested again from Samsung; the `.csr`, `.crt` and `.pri` files are its ingredients and are harmless to keep.

### 5. Build and install

```sh
cd tv
npm ci
PI_ADDRESS=192.168.1.20:8765 npm run build     # your server's IP and port
```

`PI_ADDRESS` builds the server's address into the app, so a fresh install connects without asking; it can be left out, and the app then asks on first start. Installing clears everything the app saved on the TV, but the watch history, Watch later and settings are kept on the server too (under `deploy/data/profiles/`), so with `PI_ADDRESS` set an update comes back as it was.

Open the `tv/dist` folder in VS Code (the folder holding `config.xml`, not `tv`) and choose **Run Project** in the Tizen sidebar. It packages and signs the app with your certificate profile, installs it and starts **SVTolk**.

Alternatively, the script `PI_ADDRESS=<pi-ip>:<port> ./scripts/install-on-tv.sh <tv-ip> <profile-name>` builds, signs and installs from the command line. It uses the `tizen` and `sdb` tools; if they aren't under `~/tizen-studio`, point `TIZEN_CLI` and `SDB` at them (`find ~ -name sdb -type f` finds the latter).

If the install fails with error **1010**, the certificate doesn't match this TV: create the profile again with the TV connected, choosing the existing author key.

### 6. First start

Open **SVTolk** under Apps. Unless it was built with `PI_ADDRESS`, it asks for the server's address: its IP with your port, such as `192.168.1.20:8765` (port 8000 is assumed when left out). Then pick the subtitle language, and the menu language under Settings.

Run Project installs the app as well as starting it, so it stays under Apps afterwards: VS Code and the computer can be disconnected, and Developer Mode can stay on. The distributor certificate expires after a while; when installs start failing because of it, create the profile again with the existing author key.

### Updating the app

Which changes need what:

- **Changes under `server/`** (translation, catalogue, subtitles, thumbnails): update the server (see [Updating](../deploy/README.md#updating)). The installed TV app uses them straight away.
- **Changes under `tv/`** (screens, menus, the info panel): reinstall on the TV. The installed app runs from its own copy of these files. Browsers and phones get the new version from the server at `/tv/` without reinstalling.

To reinstall: update the code on the computer, connect the TV (step 3), and repeat step 5, with `PI_ADDRESS` set. Run Project replaces the existing app and clears what it saved on the TV: with `PI_ADDRESS` the server's address comes back by itself, and the history and settings come back from the server. The TV only accepts the update when it is signed with the same author key as before.

## Using the app

### Remote control

| Key | Browsing | Playing |
|---|---|---|
| Arrows | Move | Left/Right: seek 10 s. Up/Down: subtitle language |
| OK | Open / play | Play/pause |
| Hold OK | Item menu (see below) | |
| Back | Previous screen | Stop |
| Rewind / Fast-forward | | Seek 30 s |
| Yellow | | Subtitles on/off |

The first episode you open starts translating on the server. Lines appear as soon as their part is translated (usually the first minutes within seconds), and the top-right corner shows progress.

### Watch history

The start page shows what you watched recently, with a progress line, and picks up where you stopped. When an episode is finished, its show moves on to the next one, into the next season too. After resuming, *Start over* is offered for 10 seconds.

Hold OK on a programme, or press Tools on remotes that have it, for its menu: *Play from the beginning*, *Mark as seen*, *Add to Watch later* (shows and films) and *Go to show*.

The history and the Watch later list are kept on the server too, so they survive reinstalling the app and are shared with the app in browsers and on other TVs. Settings stay with each TV.

### Looks

Settings → Look switches the whole app's style:

- **Classic**, the default: a plain streaming-app look.
- **SVTolk (Text-TV)**: styled after SVT's teletext service, with page numbers, the eight teletext colours, the remote's colour keys and a pixel font. Its thumbnails can be SVT's **Original** pictures, **Pixel** (chunky and vivid) or **Text-TV** mosaics (the default). The server makes the mosaics, since SVT's image server doesn't let the TV read image pixels.

### Menu language

Settings → Menu language sets the language of the app's own text: menus, messages and dates. It can be English, Svenska, 简体中文, Español, Deutsch, Français, Polski or Українська, and is set separately from the subtitle language; it starts out in English. In any language but Swedish, SVT's row headings and descriptions are translated too; programme titles stay as SVT wrote them. In the Text-TV look, Chinese and Ukrainian are drawn with a bundled pixel font (GNU Unifont), since the look's own font has no such letters.

Copy-protected (DRM) titles are greyed out with a red **DRM** badge and can't be played.

### When translation fails

The video pauses and a dialog says what went wrong, how far the translation got (those subtitles keep showing), and offers *Try again*, *Show Swedish* or *Change language*. Temporary problems, like an overloaded translation service, retry by themselves after 15 seconds, twice at most. A wrong API key or model, or an account out of credit, waits for you to fix it on the server. Trying again picks up where the translation stopped.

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
| `src/api/` | Typed client for the server's HTTP API |
| `src/subtitles/` | `CueTrack` (which line is on screen at a time) and `SubtitleLoader` (starts translation and polls for progress) |
| `src/player/` | `PlayerView` (controls, overlay), `stream.ts` (the TV's own player, or hls.js), the subtitle menu, translation progress and the error dialog |
| `src/looks/` | The swappable looks: `Look` interface, Classic and SVTolk, and the registry |
| `src/nav/focus.ts` | Remote-control focus over rows of cards |
| `src/ui/` | Router (screen stack and Back), cards, the row browser |
| `src/views/` | Home, categories, show page, search and settings screens |
| `static/` | Page, stylesheets (`styles.css` for Classic and shared layout, `svtolk.css` scoped to `.look-svtolk`) and the bundled font |
| `tizen/` | `config.xml` and icon for the TV package |
