import { useCallback, useEffect, useRef, useState } from "react";
import {
  isAllowedEmbeddedPlayerTarget,
  type EmbeddedPlaybackTarget,
} from "../../lib/embedded-player";
import { sleepVolume, type SleepState } from "../../lib/sleep-mode";
import { DailymotionPage } from "./DailymotionPage";
import { YouTubeEmbed } from "./YouTubeEmbed";

type PlayerJsMessage = {
  context?: unknown;
  event?: unknown;
  listener?: unknown;
  value?: unknown;
};

type Props = {
  target: EmbeddedPlaybackTarget;
  title: string;
  episodeUrl: string;
  /** Where the episode was left, for a player that can start there (YouTube's, Dailymotion's). */
  startAt?: number;
  /** The app's buttons over Dailymotion's video instead of its own. */
  appControls?: boolean;
  /** Plays the next episode, if there is one. */
  onNext?: () => void;
  onProgress?: (
    position: number,
    duration: number,
    forceSave?: boolean,
    episodeUrl?: string,
  ) => void;
  onPlaybackStateChange?: (state: "playing" | "paused" | "ended") => void;
  sleep?: Pick<SleepState, "active" | "fading" | "cap" | "startCap">;
  /** The user moved the volume inside the other site's player. */
  onVolumeSet?: () => void;
};

const PLAYER_JS_VERSION = "0.0.11";
const PROGRESS_LISTENER = "anime3rb-progress";
const PLAYBACK_LISTENER = "anime3rb-playback";
const VOLUME_LISTENER = "kurogane-volume";
const PROGRESS_EVENTS = ["timeupdate", "error"];
const PLAYBACK_EVENTS = ["play", "pause", "ended"];

function asPlayerJsMessage(value: unknown): PlayerJsMessage | null {
  let candidate = value;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate) as unknown;
    } catch {
      return null;
    }
  }
  return typeof candidate === "object" && candidate !== null
    ? candidate as PlayerJsMessage
    : null;
}

/** An episode in another site's player. */
export function EmbeddedPlayer(props: Props) {
  const { target, appControls, onNext, ...shared } = props;
  if (isAllowedEmbeddedPlayerTarget(target)) {
    if (target.provider === "youtube") return <YouTubeEmbed {...shared} url={target.url} />;
    if (target.provider === "dailymotion") {
      return <DailymotionPage {...shared} url={target.url} appControls={appControls} onNext={onNext} />;
    }
  }
  return <PlayerJsEmbed {...shared} target={target} />;
}

function PlayerJsEmbed({ target, title, episodeUrl, onProgress, onPlaybackStateChange, sleep, onVolumeSet }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const onProgressRef = useRef(onProgress);
  const onPlaybackStateChangeRef = useRef(onPlaybackStateChange);
  const lastProgress = useRef<{ position: number; duration: number } | null>(null);
  const loadTimer = useRef<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const sandboxed = target.provider === "filehost";
  onProgressRef.current = onProgress;
  onPlaybackStateChangeRef.current = onPlaybackStateChange;

  // Its volume, 0 to 100, as the user had it and as Sleep mode last set it.
  const ownVolume = useRef<number | null>(null);
  const setVolume = useRef<number | null>(null);
  const ready = useRef(false);
  const sleepRef = useRef(sleep);
  sleepRef.current = sleep;
  const onVolumeSetRef = useRef(onVolumeSet);
  onVolumeSetRef.current = onVolumeSet;

  const post = useCallback((command: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({
      context: "player.js",
      version: PLAYER_JS_VERSION,
      ...command,
    }), "*");
  }, []);

  /** Asks first: without an answer Sleep mode could make it louder. */
  const askVolume = useCallback(() => {
    if (ready.current && (sleepRef.current?.fading || setVolume.current !== null)) {
      post({ method: "getVolume", listener: VOLUME_LISTENER });
    }
  }, [post]);

  const answerVolume = useCallback((level: number) => {
    const asked = sleepRef.current;
    if (setVolume.current !== null && Math.abs(level - setVolume.current) > 1) {
      setVolume.current = null;
      onVolumeSetRef.current?.();
      return;
    }
    if (setVolume.current === null) ownVolume.current = level;
    if (ownVolume.current === null) return;
    const wanted = asked?.fading ? Math.round(sleepVolume(ownVolume.current / 100, asked) * 100) : ownVolume.current;
    setVolume.current = asked?.fading ? wanted : null;
    if (wanted !== level) post({ method: "setVolume", value: wanted });
  }, [post]);

  useEffect(askVolume, [askVolume, sleep?.fading, sleep?.cap, sleep?.startCap]);

  const clearLoadTimer = useCallback(() => {
    if (loadTimer.current !== null) {
      window.clearTimeout(loadTimer.current);
      loadTimer.current = null;
    }
  }, []);

  const retryFrame = useCallback(() => {
    clearLoadTimer();
    setLoadFailed(false);
    setRetryKey((key) => key + 1);
  }, [clearLoadTimer]);

  const flushProgress = useCallback(() => {
    const progress = lastProgress.current;
    if (!progress) return;
    onProgressRef.current?.(progress.position, progress.duration, true, episodeUrl);
  }, [episodeUrl]);

  const handleFrameFailure = useCallback(() => {
    clearLoadTimer();
    flushProgress();
    onPlaybackStateChangeRef.current?.("paused");
    lastProgress.current = null;
    setLoadFailed(true);
  }, [clearLoadTimer, flushProgress]);

  useEffect(() => {
    setLoadFailed(false);
    lastProgress.current = null;
    ready.current = false;
    ownVolume.current = null;
    setVolume.current = null;
    if (!isAllowedEmbeddedPlayerTarget(target)) return;
    clearLoadTimer();
    loadTimer.current = window.setTimeout(() => setLoadFailed(true), 20_000);
    // Shared file hosts (TopCinema, ArabSeed servers) post Player.js messages
    // from an opaque sandbox.
    // Vidfast and CineSrc refuse sandboxed frames / controls, so they run
    // unsandboxed in their own origin. The Rust navigation guard stops them
    // from navigating the app window itself.
    const expectedOrigin = sandboxed ? "null" : new URL(target.url).origin;

    const onMessage = (event: MessageEvent<unknown>) => {
      const node = frame.current;
      // Bind every message to the exact frame window as well as its origin.
      if (!node?.contentWindow || event.source !== node.contentWindow || event.origin !== expectedOrigin) return;

      const message = asPlayerJsMessage(event.data);
      if (message?.context !== "player.js") return;

      if (message.event === "error") {
        handleFrameFailure();
        return;
      }

      if (message.event === "ready") {
        // Player.js commands are JSON strings. Opaque origins cannot be named
        // as a postMessage targetOrigin, so post to the exact frame window.
        for (const [listener, events] of [
          [PROGRESS_LISTENER, PROGRESS_EVENTS],
          [PLAYBACK_LISTENER, PLAYBACK_EVENTS],
        ] as const) {
          for (const name of events) {
            node.contentWindow?.postMessage(JSON.stringify({
              context: "player.js",
              version: PLAYER_JS_VERSION,
              method: "addEventListener",
              value: name,
              listener,
            }), "*");
          }
        }
        ready.current = true;
        askVolume();
        return;
      }

      if (message.event === "getVolume" && message.listener === VOLUME_LISTENER) {
        if (typeof message.value === "number" && message.value >= 0 && message.value <= 100) answerVolume(message.value);
        return;
      }

      if (message.event === "play" || message.event === "pause" || message.event === "ended") {
        onPlaybackStateChangeRef.current?.(
          message.event === "play" ? "playing" : message.event === "ended" ? "ended" : "paused",
        );
        return;
      }

      if (message.event !== "timeupdate" || message.listener !== PROGRESS_LISTENER) return;
      if (typeof message.value !== "object" || message.value === null) return;

      const value = message.value as Record<string, unknown>;
      const position = value.seconds;
      const duration = value.duration;
      if (
        typeof position !== "number" ||
        typeof duration !== "number" ||
        !Number.isFinite(position) ||
        !Number.isFinite(duration) ||
        position < 0 ||
        duration <= 0
      ) return;

      const progress = { position: Math.min(position, duration), duration };
      lastProgress.current = progress;
      onProgressRef.current?.(progress.position, progress.duration);
    };

    const onVisibility = () => {
      if (document.hidden) flushProgress();
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("popstate", flushProgress);
    window.addEventListener("pagehide", flushProgress);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearLoadTimer();
      window.removeEventListener("message", onMessage);
      window.removeEventListener("popstate", flushProgress);
      window.removeEventListener("pagehide", flushProgress);
      document.removeEventListener("visibilitychange", onVisibility);
      flushProgress();
      lastProgress.current = null;
    };
  }, [target.url, target.provider, retryKey, clearLoadTimer, handleFrameFailure, flushProgress, askVolume, answerVolume]);

  if (!isAllowedEmbeddedPlayerTarget(target)) {
    return (
      <div className="player-error" role="alert">
        This embedded player host is not allowed. Select another source.
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="player-error" role="alert">
        <p>The embedded player could not be loaded. Check the connection or try again.</p>
        <button className="btn player-error-retry" type="button" onClick={retryFrame}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <iframe
      key={retryKey}
      ref={frame}
      className="player-embed"
      src={target.url}
      title={title}
      sandbox={sandboxed ? "allow-scripts allow-forms allow-presentation" : undefined}
      allow="autoplay; encrypted-media; fullscreen"
      allowFullScreen
      referrerPolicy="no-referrer"
      loading="eager"
      onLoad={clearLoadTimer}
      onError={handleFrameFailure}
    />
  );
}
