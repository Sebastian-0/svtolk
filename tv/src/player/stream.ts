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

/**
 * Samsung TVs play HLS themselves. Their newer browsers (Tizen 9) also refuse
 * hls.js's stream in the installed app, failing with "Media load rejected by URL
 * safety check", so the TV's own player is used there.
 */
export function playsHlsNatively(video: HTMLVideoElement, userAgent = navigator.userAgent): boolean {
  return /Tizen/i.test(userAgent) && video.canPlayType("application/vnd.apple.mpegurl") !== "";
}

/** Plays SVT's HLS streams with hls.js, or natively on Samsung TVs and where hls.js can't run. */
export const attachStream: AttachStream = (video, url, onFatal, startAt = 0) => {
  if (Hls.isSupported() && !playsHlsNatively(video)) {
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
  if (startAt > 0) {
    video.addEventListener("loadedmetadata", () => (video.currentTime = startAt), { once: true });
  }
  video.src = url;
  const onError = () => onFatal(t("playbackFailed"));
  video.addEventListener("error", onError);
  hideNativeSubtitles(video);
  return {
    destroy: () => {
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
    },
  };
};

/** Native HLS players show the stream's own subtitle tracks unless told not to. */
function hideNativeSubtitles(video: HTMLVideoElement): void {
  const hide = () => {
    for (let i = 0; i < video.textTracks.length; i++) video.textTracks[i].mode = "disabled";
  };
  video.textTracks.addEventListener("addtrack", hide);
  video.textTracks.addEventListener("change", hide);
  hide();
}
