import Hls from "hls.js";

export interface StreamHandle {
  destroy(): void;
}

export type AttachStream = (
  video: HTMLVideoElement,
  url: string,
  onFatal: (message: string) => void,
) => StreamHandle;

/** Plays SVT's HLS streams with hls.js, or natively where the browser can. */
export const attachStream: AttachStream = (video, url, onFatal) => {
  if (Hls.isSupported()) {
    const hls = new Hls({ enableWorker: true, capLevelToPlayerSize: false });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        hls.startLoad();
      } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
      } else {
        onFatal(`Playback failed (${data.details})`);
      }
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    return { destroy: () => hls.destroy() };
  }
  video.src = url;
  const onError = () => onFatal("Playback failed");
  video.addEventListener("error", onError);
  return {
    destroy: () => {
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
    },
  };
};
