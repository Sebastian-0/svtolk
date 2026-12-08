import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerView } from "../src/player/player";
import Hls from "hls.js";
import { type AttachStream, attachNative, attachStream, playsHlsNatively } from "../src/player/stream";
import type { Timers } from "../src/subtitles/loader";
import { context, fakeApi, flush, item, status } from "./helpers";

const LANGS = [
  { code: "en", name: "English", native_name: "English" },
  { code: "zh-Hans", name: "Chinese", native_name: "简体中文" },
];

const playback = {
  video_id: "v1",
  title: "Bron",
  episode_title: "Avsnitt 1",
  stream_url: "https://cdn/v1.m3u8",
  drm: false,
  live: false,
  has_subtitles: true,
  duration_s: 3000,
};

interface FakeAttach {
  attach: AttachStream;
  urls: string[];
  startAt: (number | undefined)[];
  destroyed: number;
  fatal?: (message: string) => void;
}

function fakeAttach(): FakeAttach {
  const fake: FakeAttach = {
    urls: [],
    startAt: [],
    destroyed: 0,
    attach: (_video, url, onFatal, startAt) => {
      fake.urls.push(url);
      fake.startAt.push(startAt);
      fake.fatal = onFatal;
      return { destroy: () => void (fake.destroyed += 1) };
    },
  };
  return fake;
}

function setTime(video: HTMLVideoElement, seconds: number, duration = 3000): void {
  Object.defineProperty(video, "currentTime", { value: seconds, writable: true, configurable: true });
  Object.defineProperty(video, "duration", { value: duration, configurable: true });
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("PlayerView", () => {
  it("streams from SVT and draws translated subtitles at the current time", async () => {
    const { api, calls } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/zh-Hans": status() });
    const attach = fakeAttach();
    const player = new PlayerView(context(api, { language: "zh-Hans" }), item(), attach.attach, () => LANGS);
    player.onShow();
    await flush();

    expect(attach.urls).toEqual(["https://cdn/v1.m3u8"]);
    expect(player.element.querySelector(".player__notice")?.hasAttribute("hidden")).toBe(true);
    expect(calls).toContain("POST /api/subtitles/v1/zh-Hans");
    setTime(player.video, 3.5);
    player.render();
    expect(player.subtitleBox.textContent).toBe("Goodbye\nfor now");
    setTime(player.video, 2.5);
    player.render();
    expect(player.subtitleBox.hidden).toBe(true);

    player.onHide();
    player.destroy();
    expect(attach.destroyed).toBe(1);
  });

  it("refuses DRM videos without attaching a stream", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, drm: true } });
    const attach = fakeAttach();
    const ctx = context(api);
    const player = new PlayerView(ctx, item(), attach.attach, () => LANGS);
    player.onShow();
    await flush();

    expect(attach.urls).toEqual([]);
    const dialog = player.element.querySelector<HTMLElement>(".player__message")!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain("copy-protected");
    expect(player.element.querySelector<HTMLElement>(".player__osd")!.hidden).toBe(true);
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    expect(player.onAction("back")).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
    expect(dialog.hidden).toBe(true);
    player.onHide();
  });

  it("ignores a failure that arrives after the player has closed", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, drm: true } });
    const ctx = context(api);
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    player.destroy();
    await flush();

    expect(player.element.querySelector<HTMLElement>(".player__message")!.hidden).toBe(true);
    expect(back).not.toHaveBeenCalled();
  });

  it("only notes missing subtitles in the corner when subtitles are off", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api, { subtitlesOn: false });
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();

    expect(player.element.querySelector<HTMLElement>(".player__message")!.hidden).toBe(true);
    expect(player.element.querySelector(".player__notice")?.textContent).toContain("SVT has no subtitles");
    player.onAction("stop");
    expect(back).toHaveBeenCalledTimes(1);
    player.onHide();
  });

  it("lets Stop leave while the no-subtitles message is showing", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();

    player.onAction("stop");
    expect(back).toHaveBeenCalledTimes(1);
    player.onHide();
  });

  it("plays without subtitles when SVT has none", async () => {
    const { api, calls } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();

    expect(calls.some((c) => c.includes("/api/subtitles"))).toBe(false);
    const dialog = player.element.querySelector<HTMLElement>(".player__message")!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain("SVT has no subtitles");
    expect(player.onAction("enter")).toBe(true);
    expect(dialog.hidden).toBe(true);
    player.onSubtitles(status({ state: "unavailable", cues: [] }));
    expect(dialog.hidden).toBe(true);
    player.onHide();
  });

  it("seeks, toggles play and subtitles from the remote", async () => {
    const { api } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/en": status() });
    const ctx = context(api);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    setTime(player.video, 100);
    const play = vi.spyOn(player.video, "play").mockResolvedValue();
    const pause = vi.spyOn(player.video, "pause").mockImplementation(() => undefined);

    player.onAction("right");
    expect(player.video.currentTime).toBe(110);
    player.onAction("rewind");
    expect(player.video.currentTime).toBe(80);
    player.onAction("left");
    player.onAction("left");
    player.onAction("rewind");
    player.onAction("rewind");
    expect(player.video.currentTime).toBe(0);

    Object.defineProperty(player.video, "paused", { value: true, configurable: true });
    player.onAction("enter");
    expect(play).toHaveBeenCalled();
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.onAction("playPause");
    expect(pause).toHaveBeenCalled();

    setTime(player.video, 1.5);
    player.onAction("subtitles");
    expect(player.subtitleBox.textContent).toBe("");
    expect(ctx.settings().subtitlesOn).toBe(false);
    player.onHide();
    player.destroy();
  });

  it("shows partial translations as they arrive", async () => {
    const partial = status({ state: "translating", total: 10, translated: 1, cues: status().cues.slice(0, 1) });
    const { api } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/en": partial });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();

    expect(player.element.querySelector(".player__progress")?.textContent).toBe("Translating to English10%");
    expect(player.element.querySelectorAll(".progress__bar i").length).toBe(10);
    expect(player.element.querySelectorAll(".progress__bar i.is-on").length).toBe(1);
    setTime(player.video, 1.2);
    player.render();
    expect(player.subtitleBox.textContent).toBe("Hello");
    player.onHide();
    player.destroy();
  });

  it("reports fatal stream errors", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const attach = fakeAttach();
    const player = new PlayerView(context(api), item(), attach.attach, () => LANGS);
    player.onShow();
    await flush();

    attach.fatal?.("Playback failed (manifestLoadError)");
    expect(player.element.textContent).toContain("manifestLoadError");
    expect(attach.destroyed).toBe(1);
    player.onHide();
  });
});

describe("PlayerView teardown", () => {
  it("does not start a stream when closed while loading", async () => {
    let release: (value: unknown) => void = () => undefined;
    const { api, calls } = fakeApi({ "/api/playback/v1": () => new Promise((r) => (release = r)) });
    const attach = fakeAttach();
    const player = new PlayerView(context(api), item(), attach.attach, () => LANGS);
    player.onShow();
    await flush();
    player.onHide();
    player.destroy();
    release(playback);
    await flush();

    expect(attach.urls).toEqual([]);
    expect(calls.some((c) => c.includes("/api/subtitles"))).toBe(false);
  });

  it("keeps the failure message once playback fails", async () => {
    const { api } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": status({ state: "translating", total: 10, translated: 1 }),
    });
    const attach = fakeAttach();
    const player = new PlayerView(context(api), item(), attach.attach, () => LANGS);
    player.onShow();
    await flush();
    attach.fatal?.("Playback failed (bufferAppendError)");
    player.onSubtitles(status({ state: "translating", total: 10, translated: 5 }));

    expect(player.element.textContent).toContain("bufferAppendError");
    expect(player.element.textContent).not.toContain("50%");
    player.onHide();
    player.destroy();
  });
});

describe("subtitle menu", () => {
  async function playing(settings = {}) {
    const { api, calls } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": status(),
      "/api/subtitles/v1/zh-Hans": status({ language: "zh-Hans", cues: [{ start_ms: 1000, end_ms: 2000, text: "你好" }] }),
      "/api/subtitles/v1/sv": status({ language: "sv", cues: [{ start_ms: 1000, end_ms: 2000, text: "Hej" }] }),
    });
    const ctx = context(api, settings);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    setTime(player.video, 1.5);
    return { player, ctx, calls };
  }

  const menuItems = (player: PlayerView) =>
    [...player.element.querySelectorAll(".menu__item")].map((e) => e.textContent);

  it("lists off, original and the translation languages, marking the current one", async () => {
    const { player } = await playing();

    player.onAction("down");

    expect(menuItems(player)).toEqual(["Off", "Svenska (original)", "English", "简体中文"]);
    expect(player.element.querySelector(".is-selected")?.textContent).toBe("English");
    expect(player.element.querySelector(".menu__item.is-focused")?.textContent).toBe("English");
    player.onHide();
    player.destroy();
  });

  it("switches language mid-video and remembers it", async () => {
    const { player, ctx, calls } = await playing();

    player.onAction("down");
    player.onAction("down");
    player.onAction("enter");
    await flush();
    player.render();

    expect(calls).toContain("POST /api/subtitles/v1/zh-Hans");
    expect(player.subtitleBox.textContent).toBe("你好");
    expect(ctx.settings().language).toBe("zh-Hans");
    expect(player.element.querySelector(".player__menu")?.hasAttribute("hidden")).toBe(true);
    player.onHide();
    player.destroy();
  });

  it("can show SVT's original Swedish or turn subtitles off", async () => {
    const { player, ctx } = await playing();

    player.onAction("up");
    player.onAction("up");
    player.onAction("enter");
    await flush();
    player.render();
    expect(player.subtitleBox.textContent).toBe("Hej");

    player.onAction("up");
    player.onAction("up");
    player.onAction("enter");
    player.render();
    expect(player.subtitleBox.textContent).toBe("");
    expect(ctx.settings().subtitlesOn).toBe(false);
    player.onHide();
    player.destroy();
  });

  it("closes with Back without leaving the player, and swallows keys while open", async () => {
    const { player } = await playing();
    const seekBefore = player.video.currentTime;

    player.onAction("down");
    expect(player.onAction("left")).toBe(true);
    expect(player.video.currentTime).toBe(seekBefore);
    expect(player.onAction("back")).toBe(true);
    expect(player.onAction("back")).toBe(false);
    player.onHide();
    player.destroy();
  });

  it("retries a failed translation when the same language is picked again", async () => {
    let fail = true;
    const { api, calls } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": () => (fail ? status({ state: "failed", cues: [], error: "bad key" }) : status()),
    });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    expect(player.element.textContent).toContain("bad key");

    fail = false;
    player.onAction("down");
    player.onAction("enter");
    await flush();
    setTime(player.video, 1.5);
    player.render();

    expect(calls.filter((c) => c === "POST /api/subtitles/v1/en")).toHaveLength(2);
    expect(player.subtitleBox.textContent).toBe("Hello");
    player.onHide();
    player.destroy();
  });

  it("offers the current language even before the list has loaded, and lets Stop through", async () => {
    const { api } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/en": status() });
    const ctx = context(api);
    const back = vi.spyOn(ctx.router, "back");
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => []);
    player.onShow();
    await flush();

    player.onAction("down");
    expect(player.element.querySelector(".menu__item.is-focused")?.textContent).toBe("en");
    player.onAction("stop");
    expect(back).toHaveBeenCalled();
    player.onHide();
    player.destroy();
  });

  it("doesn't translate while subtitles are off until they are turned on", async () => {
    const { player, calls } = await playing({ subtitlesOn: false });
    expect(calls.some((c) => c.includes("/api/subtitles"))).toBe(false);

    player.onAction("subtitles");
    await flush();
    player.render();

    expect(calls).toContain("POST /api/subtitles/v1/en");
    expect(player.subtitleBox.textContent).toBe("Hello");
    player.onHide();
    player.destroy();
  });
});

describe("translation failures in the player", () => {
  const instant: Timers = { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: (h) => clearTimeout(h as number) };

  async function failing(kind: string, settings = {}) {
    let attempt = 0;
    const { api, calls } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": () => {
        attempt += 1;
        return attempt === 1
          ? status({ state: "failed", error: "boom", error_kind: kind as "service", cues: status().cues.slice(0, 1) })
          : status();
      },
      "/api/subtitles/v1/sv": status({ language: "sv", cues: [{ start_ms: 1000, end_ms: 2000, text: "Hej" }] }),
    });
    const player = new PlayerView(context(api, settings), item(), fakeAttach().attach, () => LANGS, instant);
    const play = vi.spyOn(player.video, "play").mockResolvedValue();
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.onShow();
    await flush();
    return { player, calls, play };
  }

  it("pauses, explains, and retries by itself for temporary failures", async () => {
    const { player, calls, play } = await failing("service");

    expect(player.dialogOpen).toBe(true);
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(player.element.textContent).toContain("ready up to 0:02");
    for (let i = 0; i < 20 && player.dialogOpen; i++) await flush();

    expect(player.dialogOpen).toBe(false);
    expect(calls.filter((c) => c === "POST /api/subtitles/v1/en")).toHaveLength(2);
    expect(play).toHaveBeenCalled();
    player.onHide();
    player.destroy();
  });

  it("waits for the viewer when the key or model is wrong", async () => {
    const { player, calls } = await failing("config");
    await flush();

    expect(player.dialogOpen).toBe(true);
    expect(player.element.textContent).toContain("E-KEY");
    expect(calls.filter((c) => c.startsWith("POST /api/subtitles"))).toHaveLength(1);
    player.onHide();
    player.destroy();
  });

  it("can switch to SVT's Swedish from the dialog", async () => {
    const { player, calls } = await failing("config");

    player.onAction("right");
    player.onAction("enter");
    await flush();

    expect(player.dialogOpen).toBe(false);
    expect(calls).toContain("POST /api/subtitles/v1/sv");
    player.onHide();
    player.destroy();
  });

  it("explains when the Pi can't be reached at all", async () => {
    const { api } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/en": new TypeError("offline") });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS, instant);
    player.onShow();
    await flush();

    expect(player.dialogOpen).toBe(true);
    expect(player.element.textContent).toContain("Can't reach the Pi");
    player.onAction("back");
    expect(player.dialogOpen).toBe(false);
    player.onHide();
    player.destroy();
  });
});

describe("translation failure edge cases", () => {
  it("keeps the translated part on screen while retrying, and resumes a video that hadn't started", async () => {
    let attempt = 0;
    let release: (value: unknown) => void = () => undefined;
    const partial = status({ state: "failed", error: "busy", error_kind: "service", cues: status().cues.slice(0, 1) });
    const { api } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": () => (++attempt === 1 ? partial : new Promise((r) => (release = r))),
    });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS);
    const play = vi.spyOn(player.video, "play").mockResolvedValue();
    player.onShow();
    await flush();
    expect(player.dialogOpen).toBe(true);

    player.onAction("enter");
    await flush();
    setTime(player.video, 1.5);
    player.render();

    expect(player.subtitleBox.textContent).toBe("Hello");
    expect(play).toHaveBeenCalled();
    release(status());
    player.onHide();
    player.destroy();
  });

  it("stays paused after the dialog if the viewer had paused", async () => {
    const { api } = fakeApi({
      "/api/playback/v1": playback,
      "/api/subtitles/v1/en": status({ state: "translating", total: 10, translated: 1 }),
    });
    const player = new PlayerView(context(api), item(), fakeAttach().attach, () => LANGS);
    const play = vi.spyOn(player.video, "play").mockResolvedValue();
    player.onShow();
    await flush();
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.onAction("playPause");
    play.mockClear();

    player.onSubtitles(status({ state: "failed", error: "x", error_kind: "config" }));
    player.onAction("back");

    expect(play).not.toHaveBeenCalled();
    player.onHide();
    player.destroy();
  });
});

describe("Skip intro and Next episode", () => {
  it("offers Skip intro during a marked intro and jumps past it on OK", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const player = new PlayerView(context(api), item({ intro_start: 10, intro_end: 70 }), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    player.onAction("enter");
    const skip = player.element.querySelector<HTMLElement>(".player__skip")!;

    setTime(player.video, 20);
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.render();
    expect(skip.hidden).toBe(false);
    expect(skip.textContent).toBe("Skip intro");
    expect(player.onAction("enter")).toBe(true);
    expect(player.video.currentTime).toBe(70);
    expect(skip.hidden).toBe(true);
    player.onHide();
  });

  it("counts down to the next episode once the credits start, and plays it on OK", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    const replace = vi.spyOn(ctx.router, "replace").mockImplementation(() => undefined);
    const next = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
    const player = new PlayerView(ctx, item({ credits_at: 100 }), fakeAttach().attach, () => LANGS, undefined, [next]);
    player.onShow();
    await flush();
    player.onAction("enter");
    const skip = player.element.querySelector<HTMLElement>(".player__skip")!;

    setTime(player.video, 90);
    player.render();
    expect(skip.hidden).toBe(true);
    setTime(player.video, 101);
    player.render();
    expect(skip.textContent).toBe("Next episode in 9 s");
    expect(replace).not.toHaveBeenCalled();
    setTime(player.video, 110);
    player.render();
    expect(replace).toHaveBeenCalledTimes(1);
    expect((replace.mock.calls[0][0] as PlayerView).page.title).toContain("Avsnitt 2");
    player.onHide();
  });

  it("lets OK resume a paused video instead of skipping, and waits while a menu is open", async () => {
    const { api } = fakeApi({ "/api/playback/v1": playback, "/api/subtitles/v1/en": status() });
    const ctx = context(api);
    const replace = vi.spyOn(ctx.router, "replace").mockImplementation(() => undefined);
    const next = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
    const player = new PlayerView(ctx, item({ credits_at: 100 }), fakeAttach().attach, () => LANGS, undefined, [next]);
    player.onShow();
    await flush();
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);

    setTime(player.video, 101);
    Object.defineProperty(player.video, "paused", { value: true, configurable: true });
    player.render();
    player.onAction("enter");
    expect(replace).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalled();

    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.onAction("down");
    setTime(player.video, 115);
    player.render();
    expect(replace).not.toHaveBeenCalled();
    player.onHide();
  });

  it("offers going back instead of a copy-protected next episode", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const next = item({ id: "e2", drm: true });
    const player = new PlayerView(context(api), item({ credits_at: 100 }), fakeAttach().attach, () => LANGS, undefined, [next]);
    player.onShow();
    await flush();
    setTime(player.video, 101);
    player.render();
    expect(player.element.querySelector<HTMLElement>(".player__skip")!.textContent).toBe("Back");
    player.onHide();
  });

  it("offers Back when the last episode's credits start, and goes back when it ends", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, item({ credits_at: 100 }), fakeAttach().attach, () => LANGS);
    ctx.router.push(player);
    await flush();
    player.onAction("enter");
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    setTime(player.video, 101);
    player.render();
    expect(player.element.querySelector<HTMLElement>(".player__skip")!.textContent).toBe("Back");
    player.onAction("enter");
    expect(back).toHaveBeenCalledTimes(1);

    player.video.dispatchEvent(new Event("ended"));
    expect(back).toHaveBeenCalledTimes(2);
    player.onHide();
  });

  it("goes back at the end of a movie without credits marked", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    const back = vi.spyOn(ctx.router, "back").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, item({ kind: "movie", credits_at: null }), fakeAttach().attach, () => LANGS);
    ctx.router.push(player);
    await flush();
    player.video.dispatchEvent(new Event("ended"));
    expect(back).toHaveBeenCalledTimes(1);
    player.onHide();
  });
});

describe("Watch history", () => {
  const loaded = (video: HTMLVideoElement) =>
    Object.defineProperty(video, "readyState", { value: HTMLMediaElement.HAVE_METADATA, configurable: true });

  it("remembers how far it got when closed, and resumes there next time", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    const first = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    first.onShow();
    await flush();
    loaded(first.video);
    setTime(first.video, 1200);
    first.render();
    first.onHide();
    first.destroy();

    const attach = fakeAttach();
    const second = new PlayerView(ctx, item(), attach.attach, () => LANGS);
    second.onShow();
    await flush();
    expect(attach.startAt).toEqual([1200]);
    second.onHide();
  });

  it("starts from the beginning when asked, even with a place to resume", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const attach = fakeAttach();
    const player = new PlayerView(ctx, item(), attach.attach, () => LANGS, undefined, [], true);
    player.onShow();
    await flush();
    expect(attach.startAt).toEqual([0]);
    player.onHide();
  });

  it("offers Start over after resuming, and a way back in case OK was pressed by mistake", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    player.onAction("enter");
    const skip = player.element.querySelector<HTMLElement>(".player__skip")!;
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });

    setTime(player.video, 0);
    player.render();
    expect(skip.hidden).toBe(true);
    loaded(player.video);
    setTime(player.video, 1203);
    player.render();
    expect(skip.textContent).toBe("Start over");

    player.onAction("enter");
    expect(player.video.currentTime).toBe(0);
    expect(skip.textContent).toBe("Back to 20:00");
    player.onAction("enter");
    expect(player.video.currentTime).toBe(1200);
    expect(skip.hidden).toBe(true);
    player.onHide();
  });

  it("keeps where it stopped when closed before reaching it", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    loaded(player.video);
    setTime(player.video, 0);
    player.render();
    player.onHide();
    expect(ctx.history.resumeAt(item())).toBe(1200);
  });

  it("waits for the jump to where it resumes before offering Start over", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    player.onAction("enter");
    loaded(player.video);
    setTime(player.video, 0);
    player.render();
    setTime(player.video, 1200);
    player.render();
    expect(player.element.querySelector<HTMLElement>(".player__skip")!.textContent).toBe("Start over");
    player.onHide();
  });

  it("stops offering Start over once it has played a while", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    loaded(player.video);
    setTime(player.video, 1210);
    player.render();
    setTime(player.video, 1205);
    player.render();
    expect(player.element.querySelector<HTMLElement>(".player__skip")!.hidden).toBe(true);
    player.onHide();
  });

  it("counts Next episode as finished, so the show continues with the next one", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false } });
    const ctx = context(api);
    vi.spyOn(ctx.router, "replace").mockImplementation(() => undefined);
    const next = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
    const player = new PlayerView(ctx, item({ credits_at: 2800 }), fakeAttach().attach, () => LANGS, undefined, [next]);
    player.onShow();
    await flush();
    player.onAction("enter");
    loaded(player.video);
    setTime(player.video, 2700);
    Object.defineProperty(player.video, "paused", { value: false, configurable: true });
    player.render();
    setTime(player.video, 2801);
    player.render();
    player.onAction("enter");

    expect(ctx.history.progress(item())?.finished).toBe(true);
    expect(ctx.history.forShow({ id: "s-bron", title: "Bron" })?.item.id).toBe("e2");
    player.onHide();
  });

  it("looks up the next episodes on the show's page when started without them, as from the start page", async () => {
    const ep1 = item({ show_path: "/bron" });
    const ep2 = item({ id: "e2", video_id: "v2", title: "Avsnitt 2", episode: 2 });
    const details = { item: item({ kind: "show", id: "s1", video_id: null }), seasons: [{ name: "S1", episodes: [ep1, ep2] }] };
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, has_subtitles: false }, "/api/catalog/details?path=%2Fbron": details });
    const ctx = context(api);
    const replace = vi.spyOn(ctx.router, "replace").mockImplementation(() => undefined);
    const player = new PlayerView(ctx, ep1, fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    loaded(player.video);
    setTime(player.video, 3000);
    player.render();
    player.video.dispatchEvent(new Event("ended"));

    expect((replace.mock.calls[0][0] as PlayerView).page.title).toContain("Avsnitt 2");
    expect(ctx.history.forShow({ id: "s-bron", title: "Bron" })?.item.id).toBe("e2");
  });

  it("doesn't remember live broadcasts", async () => {
    const { api } = fakeApi({ "/api/playback/v1": { ...playback, live: true, has_subtitles: false } });
    const ctx = context(api);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    setTime(player.video, 1200);
    player.onHide();
    expect(ctx.history.recent()).toEqual([]);
  });

  it("drops a video SVT no longer has from the list", async () => {
    const { api } = fakeApi({});
    const ctx = context(api);
    ctx.history.record(item(), [], 1200, 3000);
    const player = new PlayerView(ctx, item(), fakeAttach().attach, () => LANGS);
    player.onShow();
    await flush();
    expect(ctx.history.recent()).toEqual([]);
    player.destroy();
  });
});

describe("playsHlsNatively", () => {
  it("uses the TV's own player on Samsung TVs that can play HLS, and hls.js elsewhere", () => {
    const video = document.createElement("video");
    const tizen = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36";
    vi.spyOn(video, "canPlayType").mockReturnValue("maybe");
    expect(playsHlsNatively(video, tizen)).toBe(true);
    expect(playsHlsNatively(video, "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0")).toBe(false);
    vi.spyOn(video, "canPlayType").mockReturnValue("");
    expect(playsHlsNatively(video, tizen)).toBe(false);
  });
});

describe("attachNative", () => {
  const URL = "https://example.com/stream.m3u8";

  /** jsdom's video has no text track list to listen to. */
  function videoElement(): HTMLVideoElement {
    const video = document.createElement("video");
    Object.defineProperty(video, "textTracks", { value: Object.assign(new EventTarget(), { length: 0 }) });
    return video;
  }

  it("switches to the fallback where the TV's own player failed, and stops that one when done", () => {
    const video = videoElement();
    const stop = vi.fn();
    const fallback = vi.fn<AttachStream>(() => ({ destroy: stop }));
    const onFatal = vi.fn();
    const handle = attachNative(video, URL, onFatal, 120, fallback);
    expect(video.getAttribute("src")).toBe(URL);
    video.dispatchEvent(new Event("error"));
    expect(fallback).toHaveBeenCalledWith(video, URL, onFatal, 120);
    expect(video.hasAttribute("src")).toBe(false);
    expect(onFatal).not.toHaveBeenCalled();
    video.dispatchEvent(new Event("error"));
    expect(fallback).toHaveBeenCalledTimes(1);
    handle.destroy();
    expect(stop).toHaveBeenCalled();
  });

  it("carries on from where playback had got to, and from the live edge on live streams", () => {
    const video = videoElement();
    const fallback = vi.fn<AttachStream>(() => ({ destroy: () => {} }));
    attachNative(video, URL, () => {}, 0, fallback);
    Object.defineProperty(video, "duration", { value: 3000, configurable: true });
    Object.defineProperty(video, "currentTime", { value: 300, configurable: true });
    video.dispatchEvent(new Event("error"));
    expect(fallback).toHaveBeenLastCalledWith(video, URL, expect.any(Function), 300);

    const live = videoElement();
    attachNative(live, URL, () => {}, 0, fallback);
    Object.defineProperty(live, "duration", { value: Infinity, configurable: true });
    Object.defineProperty(live, "currentTime", { value: 1200, configurable: true });
    live.dispatchEvent(new Event("error"));
    expect(fallback).toHaveBeenLastCalledWith(live, URL, expect.any(Function), 0);
  });

  it("leaves seeking to the resume point to the fallback", () => {
    const video = videoElement();
    attachNative(video, URL, () => {}, 600, () => ({ destroy: () => {} }));
    video.dispatchEvent(new Event("error"));
    video.currentTime = 5;
    video.dispatchEvent(new Event("loadedmetadata"));
    expect(video.currentTime).toBe(5);
  });

  it("reports the player's own error when there is nothing to fall back to", () => {
    const video = videoElement();
    Object.defineProperty(video, "error", { value: { code: 4, message: "MEDIA_ELEMENT_ERROR: Format error" } });
    const onFatal = vi.fn();
    attachNative(video, URL, onFatal, 0, null);
    video.dispatchEvent(new Event("error"));
    expect(onFatal).toHaveBeenCalledWith("Playback failed (MEDIA_ELEMENT_ERROR: Format error)");
  });
});

describe("attachStream", () => {
  const TIZEN = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36";

  afterEach(() => vi.restoreAllMocks());

  function attachTo(userAgent: string, hlsSupported: boolean): HTMLVideoElement {
    vi.spyOn(Hls, "isSupported").mockReturnValue(hlsSupported);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const video = document.createElement("video");
    Object.defineProperty(video, "textTracks", { value: Object.assign(new EventTarget(), { length: 0 }) });
    vi.spyOn(video, "canPlayType").mockReturnValue("maybe");
    attachStream(video, "https://example.com/stream.m3u8", () => {});
    return video;
  }

  it("uses the TV's own player on Samsung TVs, and hls.js elsewhere", () => {
    expect(attachTo(TIZEN, true).getAttribute("src")).toBe("https://example.com/stream.m3u8");
    expect(attachTo("Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0", true).getAttribute("src")).toBeNull();
  });

  it("uses the browser's own player where hls.js can't run", () => {
    expect(attachTo("Mozilla/5.0 (iPhone) Safari/605.1", false).getAttribute("src")).toBe("https://example.com/stream.m3u8");
  });
});
