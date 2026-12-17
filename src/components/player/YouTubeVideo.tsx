import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { YOUTUBE_FRAME_NAME, YouTubeMedia } from "../../lib/youtube-media";
import { YOUTUBE_EMBED_ORIGIN } from "../../lib/youtube-player";

/*
 * An episode of YouTube under the app's own controls: YouTube's are hidden, and
 * the player is handed to the app as if it were a <video>. Any trouble goes back
 * to YouTubeEmbed, which has YouTube's controls and says what is wrong.
 */

type Props = {
  ref: Ref<HTMLVideoElement>;
  /** `https://www.youtube-nocookie.com/embed/<video>`, already checked. */
  url: string;
  title: string;
  poster?: string;
  onToggle: () => void;
  onTrouble: () => void;
};

const LOAD_LIMIT_MS = 20_000;
/** From the player's first word to the hiding of its controls. */
const HIDE_LIMIT_MS = 5_000;

/** A webview that does not let the app into the frame will not the next time either. */
let controlsStay = false;
export const youTubeControlsStay = () => controlsStay;

function playerUrl(url: string): string {
  return `${url}?${new URLSearchParams({
    enablejsapi: "1",
    controls: "0",
    disablekb: "1",
    fs: "0",
    playsinline: "1",
    rel: "0",
    iv_load_policy: "3",
    origin: window.location.origin,
    widget_referrer: window.location.origin,
  })}`;
}

export function YouTubeVideo({ ref, url, title, poster, onToggle, onTrouble }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const trouble = useRef(onTrouble);
  trouble.current = onTrouble;
  const [played, setPlayed] = useState(false);
  const [ad, setAd] = useState(false);
  const media = useMemo(
    () => new YouTubeMedia(url.slice(url.lastIndexOf("/") + 1), () => frame.current?.contentWindow),
    [url],
  );
  useImperativeHandle(ref, () => media as unknown as HTMLVideoElement, [media]);

  useEffect(() => {
    let answered = false;
    let hidden = false;
    let limit = window.setTimeout(() => trouble.current(), LOAD_LIMIT_MS);
    const listening = window.setInterval(() => {
      frame.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
        YOUTUBE_EMBED_ORIGIN,
      );
    }, 250);

    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== YOUTUBE_EMBED_ORIGIN || !frame.current || event.source !== frame.current.contentWindow) return;
      let data = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (typeof data !== "object" || data === null) return;
      const said = data as { event?: unknown; kurogane?: unknown; hidden?: unknown };
      if (said.event === "onError") {
        trouble.current();
        return;
      }
      if (said.kurogane === "youtube" && said.hidden === true) hidden = true;
      if (!answered && (said.event === "onReady" || said.event === "initialDelivery")) {
        answered = true;
        window.clearInterval(listening);
        window.clearTimeout(limit);
        if (!hidden) {
          limit = window.setTimeout(() => {
            if (hidden) return;
            controlsStay = true;
            trouble.current();
          }, HIDE_LIMIT_MS);
        }
      }
      media.receive(data);
    };
    const onPlaying = () => setPlayed(true);
    const onAd = () => {
      setAd(media.ad);
      // A press on the advertisement left the keys in the frame.
      if (!media.ad && document.activeElement === frame.current) frame.current?.blur();
    };
    window.addEventListener("message", onMessage);
    media.addEventListener("playing", onPlaying);
    media.addEventListener("adchange", onAd);
    return () => {
      window.clearInterval(listening);
      window.clearTimeout(limit);
      window.removeEventListener("message", onMessage);
      media.removeEventListener("playing", onPlaying);
      media.removeEventListener("adchange", onAd);
      media.close();
    };
  }, [media]);

  return (
    <div className={`player-youtube${ad ? " is-ad" : ""}`} onClick={onToggle}>
      <iframe
        ref={frame}
        name={YOUTUBE_FRAME_NAME}
        src={playerUrl(url)}
        title={title}
        tabIndex={-1}
        allow="autoplay; encrypted-media"
        // YouTube refuses to play for a page that doesn't say who it is.
        referrerPolicy="strict-origin-when-cross-origin"
        loading="eager"
      />
      {!played && !ad && poster && <img src={poster} alt="" />}
    </div>
  );
}
