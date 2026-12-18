import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sleepVolume, type SleepState } from "../../lib/sleep-mode";
import { YOUTUBE_EMBED_ORIGIN } from "../../lib/youtube-player";

/*
 * An episode in YouTube's own player, visible and with YouTube's controls.
 * It is followed through the postMessage channel YouTube's IFrame API script
 * uses, as music does (lib/youtube-player.ts), so no outside script runs here.
 */

type Props = {
  /** `https://www.youtube-nocookie.com/embed/<video>`, already checked. */
  url: string;
  title: string;
  episodeUrl: string;
  /** Where the episode was left, in seconds. */
  startAt?: number;
  onProgress?: (position: number, duration: number, forceSave?: boolean, episodeUrl?: string) => void;
  onPlaybackStateChange?: (state: "playing" | "paused" | "ended") => void;
  sleep?: Pick<SleepState, "active" | "fading" | "cap" | "startCap">;
  onVolumeSet?: () => void;
  /** The episode cannot play here: the app moves on to the next server. */
  onFailed?: () => void;
  /** Opens the app's server list, offered when this one fails. */
  onChooseServer?: () => void;
};

const LOAD_LIMIT_MS = 20_000;
/** The player reports a volume it was given a moment later. */
const VOLUME_SETTLES_MS = 1_500;

function playerUrl(url: string, startAt: number): string {
  const params = new URLSearchParams({
    enablejsapi: "1",
    autoplay: "1",
    playsinline: "1",
    rel: "0",
    iv_load_policy: "3",
    origin: window.location.origin,
    widget_referrer: window.location.origin,
  });
  if (startAt >= 1) params.set("start", String(Math.floor(startAt)));
  return `${url}?${params}`;
}

function problem(code: number): string {
  if (code === 101 || code === 150) return "This episode's channel only allows it on YouTube's own site.";
  if (code === 100) return "This episode was removed from YouTube or made private.";
  return "YouTube could not play this episode. Check the connection or try again.";
}

const seconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

export function YouTubeEmbed(props: Props) {
  const { url, title, episodeUrl, startAt = 0, sleep } = props;
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const progress = useRef({ position: startAt, duration: 0 });
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Built once per attempt: a new address would reload the player.
  const src = useMemo(
    () => playerUrl(url, attempt ? progress.current.position : startAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [url, attempt],
  );

  const post = useCallback((message: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), YOUTUBE_EMBED_ORIGIN);
  }, []);

  const flush = useCallback(() => {
    const { position, duration } = progress.current;
    if (duration > 0) latest.current.onProgress?.(position, duration, true, episodeUrl);
  }, [episodeUrl]);

  // Its volume, 0 to 100: as it reports it, as the user had it, and as Sleep
  // mode last set it.
  const volume = useRef<{ now: number | null; own: number | null; set: number | null; at: number }>(
    { now: null, own: null, set: null, at: 0 },
  );
  const applyVolume = useCallback(() => {
    const state = volume.current;
    const asked = latest.current.sleep;
    if (state.now === null) return;
    if (state.set !== null && Math.abs(state.now - state.set) > 1) {
      if (performance.now() - state.at < VOLUME_SETTLES_MS) return;
      state.set = null;
      latest.current.onVolumeSet?.();
      return;
    }
    if (state.set === null) state.own = state.now;
    if (state.own === null) return;
    const wanted = asked?.fading ? Math.round(sleepVolume(state.own / 100, asked) * 100) : state.own;
    state.set = asked?.fading ? wanted : null;
    if (wanted === state.now) return;
    state.at = performance.now();
    post({ event: "command", func: "setVolume", args: [wanted] });
    if (!asked?.fading) state.now = wanted;
  }, [post]);
  useEffect(applyVolume, [applyVolume, sleep?.fading, sleep?.cap, sleep?.startCap]);

  useEffect(() => {
    if (error !== null) return;
    let ready = false;
    let state: number | null = null;
    volume.current = { now: null, own: null, set: null, at: 0 };
    const listening = window.setInterval(() => post({ event: "listening" }), 250);
    const tooLong = window.setTimeout(() => fail(0), LOAD_LIMIT_MS);

    function answered() {
      if (ready) return;
      ready = true;
      window.clearInterval(listening);
      window.clearTimeout(tooLong);
    }

    function fail(code: number) {
      window.clearInterval(listening);
      window.clearTimeout(tooLong);
      flush();
      latest.current.onPlaybackStateChange?.("paused");
      setError(problem(code));
      latest.current.onFailed?.();
    }

    function changed(next: number) {
      if (next === state) return;
      state = next;
      if (next === 1) latest.current.onPlaybackStateChange?.("playing");
      if (next === 2) {
        flush();
        latest.current.onPlaybackStateChange?.("paused");
      }
      if (next === 0) {
        flush();
        latest.current.onPlaybackStateChange?.("ended");
      }
    }

    function onMessage(event: MessageEvent<unknown>) {
      if (event.origin !== YOUTUBE_EMBED_ORIGIN || !frame.current || event.source !== frame.current.contentWindow) return;
      let data: { event?: unknown; info?: unknown } | null;
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : null;
      } catch {
        return;
      }
      if (!data || typeof data !== "object") return;
      if (data.event === "onError") {
        fail(typeof data.info === "number" ? data.info : 0);
        return;
      }
      if (data.event === "onReady") answered();
      if (data.event === "onStateChange" && typeof data.info === "number") changed(data.info);
      if ((data.event !== "initialDelivery" && data.event !== "infoDelivery") || !data.info || typeof data.info !== "object") return;
      answered();
      const info = data.info as Record<string, unknown>;
      if (seconds(info.duration) && info.duration > 0) progress.current.duration = info.duration;
      const { duration } = progress.current;
      // Before it plays the player says 0, which would forget the saved place.
      if (seconds(info.currentTime) && info.currentTime > 0 && duration > 0 && (state === 1 || state === 2)) {
        progress.current.position = Math.min(info.currentTime, duration);
        latest.current.onProgress?.(progress.current.position, duration);
      }
      if (seconds(info.volume) && info.volume <= 100) {
        volume.current.now = info.volume;
        applyVolume();
      }
      if (typeof info.playerState === "number") changed(info.playerState);
    }

    const onVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("popstate", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(listening);
      window.clearTimeout(tooLong);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("popstate", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [src, error, post, flush, applyVolume]);

  if (error !== null) {
    return (
      <div className="player-error" role="alert">
        <p>{error}</p>
        <div className="player-error-actions">
          <button
            className="btn player-error-retry"
            type="button"
            onClick={() => {
              setError(null);
              setAttempt((count) => count + 1);
            }}
          >
            Try again
          </button>
          <button className="btn player-error-retry" type="button" onClick={() => void openUrl(episodeUrl)}>
            Open on YouTube
          </button>
          {props.onChooseServer && (
            <button className="btn player-error-retry" type="button" onClick={props.onChooseServer}>
              Try another server
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <iframe
      key={attempt}
      ref={frame}
      className="player-embed"
      src={src}
      title={title}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      // YouTube refuses to play for a page that doesn't say who it is.
      referrerPolicy="strict-origin-when-cross-origin"
      loading="eager"
    />
  );
}
