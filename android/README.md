# SVTolk – Android TV app

The SVTolk app for Android TV and Google TV: TVs from Philips, Sony, TCL and others, and boxes such as the Chromecast with Google TV and the Nvidia Shield. It shows the TV app that your SVTolk server serves, so the server must be running first; see [`../deploy/README.md`](../deploy/README.md).

The app itself only shows the server's TV app full-screen and passes on the remote's keys. Updates to SVTolk reach the TV from the server, without reinstalling the app.

## Requirements

- **Android 6 or newer.** On the TV: Settings → Device Preferences (or Android settings) → About → Version.
- **Android System WebView 94 or newer,** the web engine the app runs in. Older TVs often come with an old one. Update it from the Google Play Store on the TV: search for "Android System WebView" and choose **Update** (if it only offers Open, it's already up to date). If it is too old, the app says so when it starts.

## Install

The app is not in the Play Store; you install it from this project's [releases](https://github.com/Sebastian-0/svtolk/releases). Pick one of the two ways below.

### On the TV, with the Downloader app

1. In the Google Play Store on the TV, install **Downloader** by AFTVnews.
2. Allow it to install apps: Settings → Device Preferences (or Android settings) → Security & restrictions → **Unknown sources**, and switch on **Downloader**. On some TVs Android asks for this the first time Downloader installs an app instead.
3. Open Downloader, enter this address and choose **Go**:

   ```
   https://github.com/Sebastian-0/svtolk/releases/latest/download/svtolk.apk
   ```

4. Choose **Install** when it has downloaded, then **Open**. Downloader then offers to delete the downloaded file; that's fine.

### From a computer, with adb

1. On the TV, turn on developer options: Settings → Device Preferences → About, and select **Build** seven times. Then, in Settings → Device Preferences → Developer options, switch on **USB debugging** (on some TVs also **Network debugging**).
2. On the computer, install the Android platform tools (`sudo apt install adb`, or [Google's download](https://developer.android.com/tools/releases/platform-tools)) and download `svtolk.apk` from the [latest release](https://github.com/Sebastian-0/svtolk/releases/latest).
3. Find the TV's IP address (Settings → Network & Internet), then:

   ```sh
   adb connect <tv-ip>        # confirm the prompt on the TV the first time
   adb install -r svtolk.apk
   ```

## First start

Open **SVTolk** from the TV's apps (on the home screen, it may be under "Apps" at the end of the row). It asks for the server's address: its IP address and port, such as `192.168.1.20:8765` (port 8000 is assumed when left out). After that it opens straight into SVTolk; pick the subtitle language, and the menu language under Settings.

If the server can't be reached later, the app shows the same screen with the address filled in, so you can try again or change it.

## Remote control

| Key | Browsing | Playing |
|---|---|---|
| Arrows | Move | Left/Right: seek 10 s. Up/Down: subtitle language |
| OK | Open / play | Play/pause |
| Hold OK, or Menu/Options | Item menu | |
| Back | Previous screen; leaves the app on the start page | Stop |
| Play/pause, Rewind, Fast-forward | | As labelled (seek 30 s) |
| Yellow | | Subtitles on/off |

The screen is kept on only while a video plays, so the TV's screensaver still comes on in the menus.

## Updating

Changes to SVTolk's screens and menus come from the server and need nothing on the TV. The Android app itself changes rarely; when a new release is out, install it the same way as before, over the old one. The watch history and settings are kept.

## Building it yourself

With JDK 17 and the Android SDK (platform 34):

```sh
cd android
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
```

A debug build can't be installed over a release build or the other way round, since they are signed with different keys; uninstall the other one first.

### Making a release

Pushing a tag such as `android-v1.1` makes GitHub Actions build a signed `svtolk.apk` and publish it as a release. Raise `versionCode` and `versionName` in `app/build.gradle` first, or Android refuses to install it over the previous version.

The signing key lives in the repository's Actions secrets: `ANDROID_KEYSTORE_BASE64` (the keystore file, base64-encoded), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Every release must be signed with the same key, or it can't be installed over the previous one; keep a backup of the keystore and its password outside the repository.
