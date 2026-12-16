export type Action =
  | "up"
  | "down"
  | "left"
  | "right"
  | "enter"
  | "back"
  | "play"
  | "pause"
  | "playPause"
  | "stop"
  | "forward"
  | "rewind"
  | "subtitles"
  /** Holding OK, or a menu key: what can be done with the focused item. */
  | "menu";

/** Samsung remote key codes, plus keyboard equivalents for testing in a browser. */
const KEY_CODES: Record<number, Action> = {
  37: "left",
  38: "up",
  39: "right",
  40: "down",
  13: "enter",
  10009: "back",
  27: "back",
  415: "play",
  19: "pause",
  10252: "playPause",
  32: "playPause",
  413: "stop",
  417: "forward",
  412: "rewind",
  // Yellow button: toggles subtitles in the player.
  405: "subtitles",
  // Tools, on remotes that have it.
  10135: "menu",
};

const KEY_NAMES: Record<string, Action> = {
  ArrowLeft: "left",
  ArrowUp: "up",
  ArrowRight: "right",
  ArrowDown: "down",
  Enter: "enter",
  Escape: "back",
  " ": "playPause",
  MediaPlayPause: "playPause",
  MediaPlay: "play",
  MediaPause: "pause",
  MediaStop: "stop",
  MediaFastForward: "forward",
  MediaRewind: "rewind",
  ColorF2Yellow: "subtitles",
  s: "subtitles",
  S: "subtitles",
  ContextMenu: "menu",
  m: "menu",
  M: "menu",
};

export function actionFor(event: Pick<KeyboardEvent, "keyCode" | "key">): Action | null {
  return KEY_CODES[event.keyCode] ?? KEY_NAMES[event.key] ?? null;
}

interface TizenInputDevice {
  registerKey(name: string): void;
}

/** The TV only sends media keys to apps that ask for them. */
export function registerTvKeys(): void {
  const device = (window as unknown as { tizen?: { tvinputdevice?: TizenInputDevice } }).tizen
    ?.tvinputdevice;
  if (!device) return;
  for (const name of [
    "MediaPlay",
    "MediaPause",
    "MediaPlayPause",
    "MediaStop",
    "MediaFastForward",
    "MediaRewind",
    "ColorF2Yellow",
    "Tools",
  ]) {
    try {
      device.registerKey(name);
    } catch {
      // Not every model has every key.
    }
  }
}

/** Typing into a text field must not be stolen by navigation keys. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}
