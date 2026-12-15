import Hls from "hls.js";
import { t } from "../i18n";

const MAX_NETWORK_RETRIES = 3;

export interface StreamHandle {
  destroy(): void;
}

export type AttachStream = (
  video: HTMLVideoElement,
  url: string,
  onFatal: (message: string) => void,
  startAt?: number,
) => StreamHandle;

/** Samsung TVs play HLS themselves, so their own player is used there, with hls.js only as a fallback. */
export function playsHlsNatively(video: HTMLVideoElement, userAgent = navigator.userAgent): boolean {
  return /Tizen/i.test(userAgent) && video.canPlayType("application/vnd.apple.mpegurl") !== "";
}

/** Plays SVT's HLS streams with hls.js, or natively on Samsung TVs and where hls.js can't run. */
export const attachStream: AttachStream = (video, url, onFatal, startAt = 0) => {
  if (!Hls.isSupported()) return attachNative(video, url, onFatal, startAt, null);
  if (!playsHlsNatively(video)) return attachHls(video, url, onFatal, startAt);
  return attachNative(video, url, onFatal, startAt, attachHls);
};

/** Plays with the browser's own HLS player, switching to `fallback`, if given, when that player fails. */
export function attachNative(
  video: HTMLVideoElement,
  url: string,
  onFatal: (message: string) => void,
  startAt: number,
  fallback: AttachStream | null,
): StreamHandle {
  let replacement: StreamHandle | null = null;
  const seek = () => (video.currentTime = startAt);
  if (startAt > 0) video.addEventListener("loadedmetadata", seek, { once: true });
  const onError = () => {
    video.removeEventListener("error", onError);
    video.removeEventListener("loadedmetadata", seek);
    if (!fallback) {
      onFatal(video.error?.message ? t("playbackFailedWith", { details: video.error.message }) : t("playbackFailed"));
      return;
    }
    // A live stream's position means nothing to hls.js, which finds the live edge itself.
    const live = !Number.isFinite(video.duration);
    const resumeAt = !live && video.currentTime > 0 ? video.currentTime : startAt;
    video.removeAttribute("src");
    video.load();
    replacement = fallback(video, url, onFatal, resumeAt);
  };
  video.addEventListener("error", onError);
  video.src = url;
  hideNativeSubtitles(video);
  return {
    destroy: () => {
      if (replacement) return replacement.destroy();
      video.removeEventListener("error", onError);
      video.removeEventListener("loadedmetadata", seek);
      video.removeAttribute("src");
      video.load();
    },
  };
}

function attachHls(video: HTMLVideoElement, url: string, onFatal: (message: string) => void, startAt = 0): StreamHandle {
  const hls = new Hls({
    enableWorker: true,
    capLevelToPlayerSize: false,
    // SVT's streams carry their own Swedish subtitle track; we draw ours instead.
    enableWebVTT: false,
    enableIMSC1: false,
    enableCEA708Captions: false,
    startPosition: startAt > 0 ? startAt : -1,
  });
  let networkRetries = 0;
  hls.on(Hls.Events.FRAG_LOADED, () => (networkRetries = 0));
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (!data.fatal) return;
    const manifest = data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT;
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !manifest && networkRetries < MAX_NETWORK_RETRIES) {
      networkRetries += 1;
      hls.startLoad();
    } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
      hls.recoverMediaError();
    } else {
      onFatal(t("playbackFailedWith", { details: data.details }));
    }
  });
  hls.loadSource(url);
  hls.attachMedia(video);
  return { destroy: () => hls.destroy() };
}

/** Native HLS players show the stream's own subtitle tracks unless told not to. */
function hideNativeSubtitles(video: HTMLVideoElement): void {
  const hide = () => {
    for (let i = 0; i < video.textTracks.length; i++) video.textTracks[i].mode = "disabled";
  };
  video.textTracks.addEventListener("addtrack", hide);
  video.textTracks.addEventListener("change", hide);
  hide();
}
