import type { AppContext } from "../app";
import { ApiError } from "../api/client";
import type { Item, Language, SubtitleStatus } from "../api/types";
import type { Action } from "../input/keys";
import type { Page } from "../looks/look";
import { CueTrack } from "../subtitles/track";
import { SubtitleLoader, type Timers } from "../subtitles/loader";
import { airsAt } from "../ui/card";
import { formatClock, h } from "../ui/dom";
import type { View } from "../ui/router";
import type { AttachStream, StreamHandle } from "./stream";
import { ORIGINAL, SubtitleMenu, subtitleChoices } from "./subtitleMenu";
import { autoRetryable, type DialogChoice, type FailureKind, SubtitleErrorDialog } from "./errorDialog";
import { MessageDialog } from "./messageDialog";
import { TranslationProgress } from "./progress";
import { type KeyIcon, keyIcon } from "./keyIcons";
import { languageName, t } from "../i18n";
import { nextEpisodes } from "../episodes";

const SEEK_SMALL_S = 10;
const SEEK_LARGE_S = 30;
/** How long the credits run before the next episode starts by itself. */
const NEXT_AFTER_S = 10;
const OSD_MS = 4000;
const TICK_MS = 200;
const AUTO_RETRY_AFTER_S = 15;
const MAX_AUTO_RETRIES = 2;
const FAILURE_CLOSE_S = 15;
const NO_SUBTITLES_CLOSE_S = 8;
const SAVE_EVERY_MS = 10_000;
/** How long Start over is offered after resuming, and how long it can then be undone. */
const RESTART_OFFER_S = 10;

/** Streams a video from SVT with translated subtitles drawn on top. */
export class PlayerView implements View {
  readonly element: HTMLElement;
  readonly page: Page;
  readonly video: HTMLVideoElement;
  readonly subtitleBox: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly skip: HTMLElement;
  private skipAction: "intro" | "next" | "back" | "restart" | "undoRestart" | null = null;
  /** Where playback resumed, while Start over is offered. */
  private resumedFrom: number | null = null;
  /** Where Start over jumped from, while it can be undone. */
  private restartedFrom: number | null = null;
  private live = false;
  private lastSaved = 0;
  private startAt = 0;
  /** Playback has reached where it started; until then the video's time is 0, not that. */
  private arrived = false;
  private readonly osd: HTMLElement;
  private readonly osdTime: HTMLElement;
  private readonly osdBar: HTMLElement;
  private readonly track = new CueTrack();
  private stream: StreamHandle | null = null;
  private loader: SubtitleLoader | null = null;
  private ticker: number | undefined;
  private osdTimer: number | undefined;
  private subtitlesOn: boolean;
  private language: string;
  private hasSubtitles = false;
  private readonly menu: SubtitleMenu;
  private readonly progress = new TranslationProgress();
  private readonly dialog: SubtitleErrorDialog;
  private readonly message: MessageDialog;
  private toldNoSubtitles = false;
  private retries = 0;
  private userPaused = false;
  private status: SubtitleStatus | null = null;
  private failed = false;
  private destroyed = false;
  private noticeTimer: number | undefined;

  constructor(
    private readonly ctx: AppContext,
    private readonly item: Item,
    private readonly attach: AttachStream,
    private readonly languages: () => Language[],
    dialogTimers?: Timers,
    private following: Item[] = [],
    private readonly fromStart = false,
  ) {
    this.page = { kind: "player", title: this.title() };
    this.subtitlesOn = ctx.settings().subtitlesOn;
    this.language = ctx.settings().language;
    this.menu = new SubtitleMenu((code) => this.choose(code));
    this.dialog = new SubtitleErrorDialog((choice) => this.onDialogChoice(choice), dialogTimers);
    this.message = new MessageDialog(dialogTimers);
    this.video = h("video", { class: "player__video" });
    this.video.autoplay = true;
    // iPhones otherwise play in their own full-screen player, hiding our subtitles.
    this.video.playsInline = true;
    this.video.addEventListener("click", () => {
      if (this.osd.hidden) this.showOsd();
      else this.onAction("playPause");
    });
    this.subtitleBox = h("div", { class: "player__subtitles" });
    this.notice = h("div", { class: "player__notice" });
    this.skip = h("button", { class: "player__skip", attrs: { type: "button" } });
    this.skip.hidden = true;
    this.skip.addEventListener("click", (event) => {
      event.stopPropagation();
      this.useSkip();
    });
    this.video.addEventListener("ended", () => this.playNext());
    this.osdTime = h("span", { class: "osd__time" });
    this.osdBar = h("div", { class: "osd__fill" });
    const hint = (icon: KeyIcon, colour: string, label: string) =>
      h("span", { class: "osd__hint" }, h("b", { class: `osd__key osd__key--${colour}` }, keyIcon(icon)), label);
    this.osd = h(
      "div",
      { class: "player__osd" },
      h("div", { class: "osd__top" }, h("span", { class: "osd__title", text: this.title() }), this.osdTime),
      h("div", { class: "osd__bar" }, this.osdBar),
      h(
        "div",
        { class: "osd__hints" },
        hint("upDown", "cyan", t("hintSubtitles")),
        hint("leftRight", "green", t("seconds", { n: SEEK_SMALL_S })),
        hint("rewindForward", "blue", t("seconds", { n: SEEK_LARGE_S })),
        hint("none", "yellow", t("hintSubtitlesOnOff")),
      ),
      this.touchControls(),
    );
    this.element = h(
      "div",
      { class: "view view--player is-osd" },
      this.video,
      this.osd,
      this.subtitleBox,
      this.notice,
      this.skip,
      this.progress.element,
      this.menu.element,
      this.dialog.element,
      this.message.element,
    );
  }

  /** Buttons standing in for the remote's keys on touch screens; hidden on the TV. */
  private touchControls(): HTMLElement {
    const button = (label: string, action: Action) => {
      const element = h("button", { class: "osd__button", attrs: { type: "button" }, text: label });
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        this.onAction(action);
      });
      return element;
    };
    return h(
      "div",
      { class: "osd__touch" },
      button(`−${t("seconds", { n: SEEK_SMALL_S })}`, "left"),
      button("▶ ❚❚", "playPause"),
      button(`+${t("seconds", { n: SEEK_SMALL_S })}`, "right"),
      button(t("hintSubtitles"), "up"),
      button(t("hintSubtitlesOnOff"), "subtitles"),
    );
  }

  private title(): string {
    const item = this.item;
    return item.kind === "episode" && item.show_title ? `${item.show_title} – ${item.title}` : item.title;
  }

  onShow(): void {
    if (!this.stream && !this.failed) void this.begin();
    this.ticker = window.setInterval(() => this.render(), TICK_MS);
  }

  onHide(): void {
    window.clearInterval(this.ticker);
    this.video.pause();
    this.saveProgress();
  }

  destroy(): void {
    this.destroyed = true;
    window.clearTimeout(this.osdTimer);
    window.clearTimeout(this.noticeTimer);
    this.dialog.close();
    this.message.dismiss();
    this.loader?.stop();
    this.stream?.destroy();
  }

  private async begin(): Promise<void> {
    const videoId = this.item.video_id;
    if (!videoId) return this.fail(t("nothingToPlay"));
    this.setNotice(t("loading"));
    let playback;
    try {
      playback = await this.ctx.api.playback(videoId);
    } catch (e) {
      if (this.destroyed) return;
      if (e instanceof ApiError && e.status === 404) this.ctx.history.forget(this.item);
      return this.fail(t("videoLoadFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
    if (playback.drm) return this.fail(t("videoDrm"));
    if (!playback.stream_url) return this.fail(t("noStream"));
    if (this.destroyed) return;
    this.live = playback.live;
    this.startAt = this.live || this.fromStart ? 0 : this.ctx.history.resumeAt(this.item);
    if (this.startAt > 0) this.resumedFrom = this.startAt;
    this.stream = this.attach(this.video, playback.stream_url, (message) => this.fail(message), this.startAt);
    this.lastSaved = Date.now();
    if (this.following.length === 0) void this.findFollowing();
    this.setNotice("");
    this.showOsd();
    this.hasSubtitles = playback.has_subtitles;
    if (!this.hasSubtitles) {
      this.tellNoSubtitles();
      return;
    }
    if (this.subtitlesOn) await this.load(this.language);
  }

  private languageName(code: string): string {
    if (code === ORIGINAL) return languageName("sv", t("swedish"));
    const language = this.languages().find((l) => l.code === code);
    return languageName(code, language?.name ?? code);
  }

  /** Replaces the subtitles on screen with `code`'s; `keep` leaves the current lines up until new ones arrive. */
  private async load(code: string, keep = false): Promise<void> {
    const videoId = this.item.video_id;
    if (!videoId || this.destroyed || this.failed) return;
    this.loader?.stop();
    this.language = code;
    this.status = null;
    if (!keep) this.track.set([]);
    this.render();
    this.loader = new SubtitleLoader(
      this.ctx.api,
      videoId,
      code,
      (status) => this.onSubtitles(status),
      (message) => this.showFailure("connection", message),
    );
    this.progress.update(null, this.languageName(code));
    await this.loader.start();
  }

  private choose(code: string | null): void {
    if (code === null) {
      this.setSubtitlesOn(false);
      return;
    }
    this.subtitlesOn = true;
    this.retries = 0;
    this.ctx.saveSettings({ ...this.ctx.settings(), subtitlesOn: true, language: code });
    const stuck = this.status?.state === "failed" || this.status?.state === "unavailable";
    if (code !== this.language || this.loader === null || stuck) void this.load(code);
    else this.render();
  }

  private setSubtitlesOn(on: boolean): void {
    this.subtitlesOn = on;
    this.ctx.saveSettings({ ...this.ctx.settings(), subtitlesOn: on });
    this.setNotice(t(on ? "subtitlesOn" : "subtitlesOff"), 2000);
    if (!on) {
      this.loader?.stop();
      this.loader = null;
      this.progress.hide();
    }
    if (on && this.loader === null && this.hasSubtitles) void this.load(this.language);
    this.render();
  }

  onSubtitles(status: SubtitleStatus): void {
    if (this.failed) return;
    this.status = status;
    this.track.set(status.cues);
    this.progress.update(status, this.languageName(this.language));
    if (status.state === "done") this.retries = 0;
    if (status.state === "unavailable") this.tellNoSubtitles();
    if (status.state === "failed") this.showFailure(status.error_kind ?? "internal", status.error ?? "unknown error");
    this.render();
  }

  private showFailure(kind: FailureKind, detail: string): void {
    if (this.failed || this.destroyed || !this.subtitlesOn) return;
    const cues = this.status?.cues ?? [];
    const canRetry = autoRetryable(kind) && this.retries < MAX_AUTO_RETRIES;
    this.progress.hide();
    this.menu.close();
    this.video.pause();
    this.dialog.open({
      kind,
      detail,
      languageName: this.languageName(this.language),
      readyUntilMs: cues.length ? cues[cues.length - 1].end_ms : 0,
      retryInS: canRetry ? AUTO_RETRY_AFTER_S : null,
      offerSwedish: this.language !== ORIGINAL,
    });
  }

  private onDialogChoice(choice: DialogChoice): void {
    if (choice === "retry" || choice === "autoRetry") {
      if (choice === "autoRetry") this.retries += 1;
      void this.load(this.language, true);
    } else if (choice === "swedish") {
      this.choose(ORIGINAL);
    } else if (choice === "language") {
      this.menu.open(subtitleChoices(this.languages(), this.language), this.language);
    }
    if (!this.userPaused) void this.video.play();
  }

  get dialogOpen(): boolean {
    return this.dialog.isOpen;
  }

  private fail(message: string): void {
    if (this.destroyed) return;
    this.failed = true;
    this.progress.hide();
    this.dialog.close();
    this.loader?.stop();
    this.stream?.destroy();
    this.stream = null;
    this.setNotice("");
    this.menu.close();
    window.clearTimeout(this.osdTimer);
    this.setOsd(false);
    this.message.open(
      {
        title: message,
        button: t("back"),
        closeInS: FAILURE_CLOSE_S,
        countdown: "goingBackIn",
        modal: true,
      },
      () => this.ctx.router.back(),
    );
  }

  private tellNoSubtitles(): void {
    if (this.failed) return;
    if (this.toldNoSubtitles || !this.subtitlesOn) {
      this.setNotice(t("noSubtitles"), 6000);
      return;
    }
    this.toldNoSubtitles = true;
    this.message.open({
      title: t("noSubtitles"),
      button: t("ok"),
      closeInS: NO_SUBTITLES_CLOSE_S,
      countdown: "closingIn",
      modal: false,
    });
  }

  private setNotice(text: string, hideAfterMs?: number): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.textContent = text;
    this.notice.hidden = !text;
    if (hideAfterMs) {
      this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), hideAfterMs);
    }
  }

  /** Started where the next episodes weren't known, such as the start page: looks them up on the show's page. */
  private async findFollowing(): Promise<void> {
    const showPath = this.item.kind === "episode" ? this.item.show_path : null;
    if (!showPath) return;
    try {
      const details = await this.ctx.api.details(showPath);
      if (this.following.length === 0) this.following = nextEpisodes(details.seasons, this.item);
    } catch {
      // Without them there is just no Next episode.
    }
  }

  private next(): Item | null {
    const next = this.following[0];
    return next && !next.drm && !airsAt(next) ? next : null;
  }

  /** Remembers how far this got, so it can be resumed and shows as watched. */
  private saveProgress(finished = false): void {
    if (this.stream === null || this.failed || this.live || !this.arrived) return;
    const duration = Number.isFinite(this.video.duration) && this.video.duration > 0 ? this.video.duration : (this.item.duration_s ?? 0);
    this.ctx.history.record(this.item, this.following, this.video.currentTime, duration, finished);
    this.lastSaved = Date.now();
  }

  /**
   * Offers Start over just after resuming, then a way back in case it was pressed
   * by mistake; Skip intro during a marked intro; and Next episode once the credits start.
   */
  private updateSkip(): void {
    const now = this.video.currentTime;
    const item = this.item;
    let label = "";
    this.skipAction = null;
    const busy = this.menu.isOpen || this.dialog.isOpen || this.message.isOpen;
    const playing = this.stream !== null && !this.failed;
    if (!this.arrived && this.video.readyState >= HTMLMediaElement.HAVE_METADATA && now >= this.startAt - 1) {
      this.arrived = true;
    }
    const offset = this.resumedFrom === null ? 0 : now - this.resumedFrom;
    if (this.arrived && (offset < -1 || offset >= RESTART_OFFER_S)) this.resumedFrom = null;
    if (this.restartedFrom !== null && now >= RESTART_OFFER_S) this.restartedFrom = null;
    if (playing && this.arrived && this.resumedFrom !== null) {
      this.skipAction = "restart";
      label = t("startOver");
    } else if (playing && this.restartedFrom !== null) {
      this.skipAction = "undoRestart";
      label = t("backTo", { time: formatClock(this.restartedFrom) });
    } else if (playing && item.intro_end && now >= (item.intro_start ?? 0) && now < item.intro_end - 1) {
      this.skipAction = "intro";
      label = t("skipIntro");
    } else if (playing && item.credits_at && now >= item.credits_at && this.next()) {
      const left = Math.ceil(item.credits_at + NEXT_AFTER_S - now);
      if (left <= 0 && !busy) {
        this.playNext();
        return;
      }
      this.skipAction = "next";
      label = t("nextEpisodeIn", { n: Math.max(left, 0) });
    } else if (playing && item.credits_at && now >= item.credits_at) {
      this.skipAction = "back";
      label = t("back");
    }
    if (this.skip.textContent !== label) this.skip.textContent = label;
    this.skip.hidden = this.skipAction === null;
  }

  private useSkip(): void {
    if (this.skipAction === "restart" && this.resumedFrom !== null) {
      this.restartedFrom = this.resumedFrom;
      this.resumedFrom = null;
      this.video.currentTime = 0;
      this.render();
    } else if (this.skipAction === "undoRestart" && this.restartedFrom !== null) {
      this.video.currentTime = this.restartedFrom;
      this.restartedFrom = null;
      this.render();
    } else if (this.skipAction === "intro" && this.item.intro_end) {
      this.video.currentTime = this.item.intro_end;
      this.render();
    } else if (this.skipAction === "next") {
      this.playNext();
    } else if (this.skipAction === "back") {
      this.ctx.router.back();
    }
  }

  /** Plays the next episode, or goes back to where this was started when nothing follows. */
  private playNext(): void {
    if (this.destroyed) return;
    this.saveProgress(true);
    const next = this.next();
    if (!next) {
      if (this.ctx.router.top === this) this.ctx.router.back();
      return;
    }
    this.ctx.router.replace(new PlayerView(this.ctx, next, this.attach, this.languages, undefined, this.following.slice(1)));
  }

  render(): void {
    const text = this.subtitlesOn ? this.track.textAt(this.video.currentTime * 1000) : "";
    if (this.subtitleBox.textContent !== text) this.subtitleBox.textContent = text;
    this.subtitleBox.hidden = !text;
    const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0;
    this.osdTime.textContent = `${formatClock(this.video.currentTime)} / ${formatClock(duration)}`;
    this.osdBar.style.width = duration ? `${(100 * this.video.currentTime) / duration}%` : "0%";
    this.updateSkip();
    if (!this.video.paused && Date.now() - this.lastSaved >= SAVE_EVERY_MS) this.saveProgress();
  }

  /** The top bar shows along with the controls, so it doesn't cover the picture while watching. */
  private setOsd(visible: boolean): void {
    this.osd.hidden = !visible;
    this.element.classList.toggle("is-osd", visible);
  }

  private showOsd(): void {
    this.setOsd(true);
    window.clearTimeout(this.osdTimer);
    this.osdTimer = window.setTimeout(() => {
      if (!this.video.paused) this.setOsd(false);
    }, OSD_MS);
  }

  private seek(seconds: number): void {
    const duration = Number.isFinite(this.video.duration) ? this.video.duration : Infinity;
    this.video.currentTime = Math.max(0, Math.min(this.video.currentTime + seconds, duration - 1));
  }

  onAction(action: Action): boolean {
    if (this.message.onAction(action)) return true;
    if (this.dialog.isOpen) return this.dialog.onAction(action);
    if (this.menu.isOpen && this.menu.onAction(action)) return true;
    if (action === "enter" && this.skipAction && !this.video.paused) {
      this.useSkip();
      return true;
    }
    if (action === "back") return false;
    if (this.failed) return true;
    switch (action) {
      case "up":
      case "down":
        if (this.hasSubtitles) {
          this.menu.open(subtitleChoices(this.languages(), this.language), this.subtitlesOn ? this.language : null);
          return true;
        }
        break;
      case "enter":
      case "playPause":
        this.userPaused = !this.video.paused;
        if (this.video.paused) void this.video.play();
        else this.video.pause();
        break;
      case "play":
        this.userPaused = false;
        void this.video.play();
        break;
      case "pause":
        this.userPaused = true;
        this.video.pause();
        break;
      case "left":
        this.seek(-SEEK_SMALL_S);
        break;
      case "right":
        this.seek(SEEK_SMALL_S);
        break;
      case "rewind":
        this.seek(-SEEK_LARGE_S);
        break;
      case "forward":
        this.seek(SEEK_LARGE_S);
        break;
      case "subtitles":
        this.setSubtitlesOn(!this.subtitlesOn);
        break;
      case "stop":
        this.ctx.router.back();
        return true;
      default:
        break;
    }
    this.showOsd();
    this.render();
    return true;
  }

  get subtitleStatus(): SubtitleStatus | null {
    return this.status;
  }
}
