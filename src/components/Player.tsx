import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Cue,
  Episode,
  EpisodeData,
  Progress,
  formatTime,
  loadCues,
  thumbnailInfo,
  episode as fetchEpisode,
  progressFor,
  saveProgress,
  skips as fetchSkips,
} from "../lib/api";
import { Icon } from "./Icon";
import { isCurrentMediaSourceEvent, isFatalMediaError } from "../lib/media-source-guard";
import { ProgressCheckpoint } from "../lib/progress-checkpoint";
import { hasBufferAdvanced, shouldFailStalledSource, MEDIA_STALL_TIMEOUT_MS } from "../lib/media-stall";
import { shouldResumeEpisode } from "../lib/episode-progress.js";
import { preferredSourceOrder, sourceQualityLabel } from "../lib/source-quality";
import { hasFreshSourceUrls, isRetryableMediaFailure, preserveSourceOrder, recordSourceFailure, shouldRefreshSources } from "../lib/source-refresh-policy";
import { IS_DESKTOP, readAmbientPreference, shouldGlow, writeAmbientPreference } from "../lib/ambient";
import { disposeHalo, hideHalo, prepareHalo, showHalo, syncHalo } from "../lib/halo";

declare global {
  interface Window {
    Anime3rbAndroid?: {
      setPlayerUiState: (fullscreen: boolean) => void;
      setPlayerPlaybackActive: (active: boolean) => void;
    };
  }
}

type Props = {
  url: string;
  animeName: string;
  animeImage: string;
  episode: Episode;
  next?: Episode;
  onNext: (episode: Episode) => void;
  onProgressSaved: () => void;
};

const DOUBLE_TAP_MS = 300;

export default function Player({ url, animeName, animeImage, episode, next, onNext, onProgressSaved }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const settingsRoot = useRef<HTMLDivElement>(null);
  const idle = useRef<number | null>(null);
  const cursorIdle = useRef<number | null>(null);
  const latestMenu = useRef(false);
  const lastTouch = useRef<{ at: number; side: "left" | "right" } | null>(null);
  const tapCandidate = useRef<{ pointerId: number; startX: number; startY: number; side: "left" | "right"; moved: boolean } | null>(null);
  const touchGesture = useRef<{ pointerId: number; startY: number; startVolume: number; active: boolean } | null>(null);
  const seekFeedbackTimer = useRef<number | null>(null);
  const tapTimer = useRef<number | null>(null);
  const pointerType = useRef("");
  const latestLocked = useRef(false);
  const activeEpisodeUrl = useRef(url);
  const videoEpisodeUrl = useRef("");
  const sourceSwitchTimeRef = useRef(0);
  const autoplayEpisodeRef = useRef(false);
  const activeSourceRef = useRef(0);
  const activeSourceUrlRef = useRef("");
  const sourceOrderRef = useRef<number[]>([]);
  const failedSourcesRef = useRef(new Set<number>());
  const sourceFailureKindsRef = useRef(new Map<number, "network" | "other">());
  const sourceRefreshAttemptedRef = useRef(false);
  const sourceRefreshNeededRef = useRef(false);
  const sourceRefreshInFlightRef = useRef(false);
  const sourceSelectionVersionRef = useRef(0);
  const pendingRefreshPositionRef = useRef<number | null>(null);
  const stalledTimerRef = useRef<number | null>(null);
  const lastBufferedEndRef = useRef(0);
  const lastBufferedSourceRef = useRef(-1);
  const pendingSourceResumeRef = useRef<(() => void) | null>(null);
  const resumeAfterSourceSwitchRef = useRef(false);
  const playbackIntentRef = useRef(false);
  const resumeAppliedForUrl = useRef("");
  const progressCheckpoint = useRef(new ProgressCheckpoint());
  const lastUiTimeSecond = useRef(-1);
  const dataEpisodeUrl = useRef("");
  const skipRequestFor = useRef("");
  const cueLoadingFor = useRef<string | null>(null);
  const cueRetryAt = useRef(0);
  activeEpisodeUrl.current = url;

  const [data, setData] = useState<EpisodeData | null>(null);
  const [error, setError] = useState("");
  const [playbackMessage, setPlaybackMessage] = useState("");
  const [failedSources, setFailedSources] = useState<number[]>([]);
  const [source, setSource] = useState(0);
  const [sourceRetryKey, setSourceRetryKey] = useState(0);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => {
    try {
      const saved = localStorage.getItem("a3:volume");
      const value = saved === null ? 1 : Number(saved);
      return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
    } catch {
      return 1;
    }
  });
  const [menu, setMenu] = useState(false);
  const [settingsPage, setSettingsPage] = useState<"main" | "quality">("main");
  const [hidden, setHidden] = useState(false);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [theater, setTheater] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [seekFeedback, setSeekFeedback] = useState<"left" | "right" | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [ranges, setRanges] = useState<{ start: number; end: number }[]>([]);
  const [ambient, setAmbient] = useState(readAmbientPreference);
  const glow = useRef<HTMLCanvasElement | null>(null);

  const current = data?.sources[source];
  const ended = Boolean(video.current?.ended);
  latestLocked.current = locked;
  latestMenu.current = menu;

  const glowOn = IS_DESKTOP && shouldGlow(ambient, Boolean(current), fullscreen, theater);

  // Paint the current frame into a tiny canvas; CSS blurs and stretches it.
  useEffect(() => {
    const canvas = glow.current;
    const node = video.current;
    if (!ambient || !canvas || !node) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    let frame = 0;
    let last = 0;
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      if (node.readyState < 2 || now - last < 100) return;
      last = now;
      try {
        context.drawImage(node, 0, 0, canvas.width, canvas.height);
      } catch {
        // The next frame will try again.
      }
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [ambient, url, source, sourceRetryKey]);

  // Show or hide the desktop halo. It is created from the frontend because
  // building a window inside a Rust command deadlocks the UI thread.
  useEffect(() => {
    if (glowOn) void showHalo();
    else disposeHalo();
  }, [glowOn]);

  // Preload only while the feature is enabled; never create a hidden webview
  // for users who have disabled cinematic light.
  useEffect(() => {
    if (ambient && current) void prepareHalo();
  }, [ambient, current?.src]);

  // Feed the halo the same source and position, and answer its ready signal.
  useEffect(() => {
    if (!glowOn || !current) return;

    const send = () => {
      const node = video.current;
      if (!node) return;
      syncHalo({ src: current.src, time: node.currentTime, playing: !node.paused });
    };

    send();
    const off = listen("ambient-ready", send);
    const timer = window.setInterval(send, 2000);
    return () => {
      window.clearInterval(timer);
      void off.then((stop) => stop());
    };
  }, [glowOn, current, playing]);

  // Do not leave a glowing ring on the desktop while the app is minimized.
  useEffect(() => {
    if (!glowOn) return;
    const onVisibility = () => {
      if (document.hidden) void hideHalo();
      else void showHalo();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [glowOn]);

  useEffect(() => () => disposeHalo(), []);

  const clearStalledTimer = useCallback(() => {
    if (stalledTimerRef.current !== null) {
      window.clearTimeout(stalledTimerRef.current);
      stalledTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setPlaybackMessage("");
    setFailedSources([]);
    failedSourcesRef.current.clear();
    sourceFailureKindsRef.current.clear();
    sourceRefreshAttemptedRef.current = false;
    sourceRefreshNeededRef.current = false;
    sourceRefreshInFlightRef.current = false;
    sourceSelectionVersionRef.current = 0;
    pendingRefreshPositionRef.current = null;
    sourceOrderRef.current = [];
    activeSourceRef.current = 0;
    activeSourceUrlRef.current = "";
    setSource(0);
    setSourceRetryKey(0);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setBuffering(false);
    setBuffered(0);
    videoEpisodeUrl.current = "";
    resumeAppliedForUrl.current = "";
    progressCheckpoint.current.reset(0);
    lastUiTimeSecond.current = -1;
    const videoNode = video.current;
    autoplayEpisodeRef.current = Boolean(videoNode && !videoNode.paused && !videoNode.ended);
    playbackIntentRef.current = autoplayEpisodeRef.current;
    resumeAfterSourceSwitchRef.current = false;
    clearStalledTimer();
    if (videoNode && pendingSourceResumeRef.current) {
      videoNode.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (videoNode) {
      videoNode.pause();
      videoNode.removeAttribute("src");
      videoNode.load();
    }
    setCues([]);
    dataEpisodeUrl.current = "";
    skipRequestFor.current = "";
    cueLoadingFor.current = null;
    cueRetryAt.current = 0;
    setRanges([]);
    fetchEpisode(url)
      .then((result) => {
        if (!live) return;
        dataEpisodeUrl.current = url;
        if (!result.sources.length) {
          setError("No free video sources are available for this episode.");
          return;
        }
        const order = preferredSourceOrder(result.sources, /Android/i.test(navigator.userAgent || ""));
        sourceOrderRef.current = order;
        const best = order[0] ?? 0;
        activeSourceRef.current = best;
        setData(result);
        setSource(best);
      })
      .catch((reason) => live && setError(String(reason)));
    return () => {
      live = false;
    };
  }, [url]);

  const ensureCues = useCallback(async () => {
    const episodeUrl = url;
    const episodeData = data;
    if (
      !episodeData ||
      dataEpisodeUrl.current !== episodeUrl ||
      activeEpisodeUrl.current !== episodeUrl ||
      cueLoadingFor.current === episodeUrl ||
      cues.length > 0 ||
      Date.now() < cueRetryAt.current
    ) return;

    cueLoadingFor.current = episodeUrl;
    try {
      let thumbnailUrl = episodeData.thumbs;
      if (!thumbnailUrl && episodeData.thumbnail_page) {
        const metadata = await thumbnailInfo(episodeData.thumbnail_page);
        if (activeEpisodeUrl.current !== episodeUrl || dataEpisodeUrl.current !== episodeUrl) return;
        if (metadata.poster || metadata.thumbs) {
          setData((currentData) => currentData && dataEpisodeUrl.current === episodeUrl
            ? {
                ...currentData,
                poster: metadata.poster || currentData.poster,
                thumbs: metadata.thumbs || currentData.thumbs,
              }
            : currentData);
        }
        thumbnailUrl = metadata.thumbs;
      }

      if (thumbnailUrl) {
        const list = await loadCues(thumbnailUrl);
        if (activeEpisodeUrl.current !== episodeUrl || dataEpisodeUrl.current !== episodeUrl) return;
        if (list.length) {
          setCues(list);
          cueRetryAt.current = 0;
          return;
        }
      }
      cueRetryAt.current = Date.now() + 8000;
    } catch {
      cueRetryAt.current = Date.now() + 4000;
    } finally {
      if (cueLoadingFor.current === episodeUrl) cueLoadingFor.current = null;
    }
  }, [data, cues.length, url]);

  useEffect(() => {
    if (data && dataEpisodeUrl.current === url) void ensureCues();
  }, [data?.thumbs, data?.thumbnail_page, ensureCues, url]);

  useEffect(() => {
    // AniSkip needs the real media duration; zero is only the pre-metadata state.
    if (
      dataEpisodeUrl.current !== url ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      skipRequestFor.current === url
    ) return;

    // Run once per episode even if metadata or artwork updates trigger more renders.
    skipRequestFor.current = url;
    fetchSkips(animeName, episode.number, duration)
      .then((result) => {
        if (activeEpisodeUrl.current !== url) return;
        setRanges(result.ranges);
      })
      .catch(() => {});
  }, [url, animeName, episode.number, duration]);

  const save = useCallback(
    (entry: Progress) => {
      saveProgress({ ...entry, url, anime: animeName, image: animeImage, name: `Episode ${episode.number}` });
      onProgressSaved();
    },
    [url, animeName, animeImage, episode, onProgressSaved]
  );

  const failSource = useCallback((failedIndex: number, failureKind: "network" | "other" = "other") => {
    if (
      dataEpisodeUrl.current !== activeEpisodeUrl.current ||
      failedIndex !== activeSourceRef.current
    ) return;

    const failureKinds = recordSourceFailure(sourceFailureKindsRef.current, failedIndex, failureKind);
    sourceFailureKindsRef.current = failureKinds;
    const failed = new Set(failedSourcesRef.current);
    if (failed.has(failedIndex)) {
      sourceRefreshNeededRef.current = shouldRefreshSources(
        sourceOrderRef.current,
        failed,
        failureKinds,
        sourceRefreshAttemptedRef.current,
      );
      if (sourceRefreshNeededRef.current) {
        setPlaybackMessage("All video sources failed. Tap Play to refresh the source list.");
      }
      return;
    }

    failed.add(failedIndex);
    failedSourcesRef.current = failed;
    setFailedSources(Array.from(failed));

    const node = video.current;
    resumeAfterSourceSwitchRef.current = playbackIntentRef.current || Boolean(node && !node.paused);
    if (node && pendingSourceResumeRef.current) {
      node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (node && !node.paused) node.pause();
    setPlaying(false);
    setBuffered(0);

    const nextIndex = sourceOrderRef.current.find((index) => !failed.has(index));
    if (nextIndex !== undefined) {
      setPlaybackMessage("This source failed. Trying another quality…");
      setBuffering(true);
      setSource(nextIndex);
      return;
    }

    playbackIntentRef.current = false;
    resumeAfterSourceSwitchRef.current = false;
    setBuffering(false);
    sourceRefreshNeededRef.current = shouldRefreshSources(
      sourceOrderRef.current,
      failed,
      sourceFailureKindsRef.current,
      sourceRefreshAttemptedRef.current,
    );
    setPlaybackMessage(sourceRefreshNeededRef.current
      ? "All video sources failed. Tap Play to refresh the source list."
      : "Unable to play this video. Select another quality or tap Play to retry.");
  }, []);

  const requestPlay = useCallback((node: HTMLVideoElement | null = video.current) => {
    if (!node) return;
    const episodeUrl = activeEpisodeUrl.current;
    playbackIntentRef.current = true;
    setPlaybackMessage("");

    void node.play().then(() => {
      if (video.current === node && activeEpisodeUrl.current === episodeUrl) {
        setPlaybackMessage("");
      }
    }).catch((reason: unknown) => {
      if (video.current !== node || activeEpisodeUrl.current !== episodeUrl) return;
      const name = typeof reason === "object" && reason !== null && "name" in reason
        ? String((reason as { name?: unknown }).name ?? "")
        : "";
      if (name === "AbortError") return;
      if (name === "NotSupportedError") {
        failSource(activeSourceRef.current);
        return;
      }

      playbackIntentRef.current = false;
      resumeAfterSourceSwitchRef.current = false;
      setPlaying(false);
      setBuffering(false);
      setPlaybackMessage("Playback is paused. Tap Play to start.");
    });
  }, [failSource]);

  const refreshEpisodeSources = useCallback(async () => {
    const episodeUrl = activeEpisodeUrl.current;
    const previousData = data;
    const selectionVersion = sourceSelectionVersionRef.current;
    const node = video.current;
    if (
      !node ||
      !previousData ||
      dataEpisodeUrl.current !== episodeUrl ||
      sourceRefreshAttemptedRef.current ||
      sourceRefreshInFlightRef.current
    ) return;

    sourceRefreshAttemptedRef.current = true;
    sourceRefreshNeededRef.current = false;
    sourceRefreshInFlightRef.current = true;
    const mediaPosition = Number.isFinite(node.currentTime) ? Math.max(0, node.currentTime) : 0;
    const savedPosition = progressFor(episodeUrl);
    const resumePosition = Math.max(mediaPosition, Number.isFinite(savedPosition) ? savedPosition : 0);
    clearStalledTimer();
    setPlaybackMessage("Refreshing video sources…");
    setBuffering(true);

    try {
      const refreshed = await fetchEpisode(episodeUrl);
      if (
        activeEpisodeUrl.current !== episodeUrl ||
        dataEpisodeUrl.current !== episodeUrl ||
        sourceSelectionVersionRef.current !== selectionVersion
      ) return;

      if (!refreshed.sources.length || !hasFreshSourceUrls(previousData.sources, refreshed.sources)) {
        setBuffering(false);
        setPlaybackMessage("No fresh video URLs were returned. Select a quality or try Play again.");
        return;
      }

      const refreshedFallbackOrder = preferredSourceOrder(
        refreshed.sources,
        /Android/i.test(navigator.userAgent || "")
      );
      const refreshedOrder = preserveSourceOrder(
        previousData.sources,
        sourceOrderRef.current,
        refreshed.sources,
        refreshedFallbackOrder
      );
      const first = refreshedOrder[0];
      if (first === undefined) {
        setBuffering(false);
        setPlaybackMessage("No playable video sources were found after refreshing.");
        return;
      }

      activeSourceUrlRef.current = "";
      clearStalledTimer();
      sourceOrderRef.current = refreshedOrder;
      activeSourceRef.current = first;
      failedSourcesRef.current.clear();
      sourceFailureKindsRef.current.clear();
      setFailedSources([]);
      pendingRefreshPositionRef.current = resumePosition;
      playbackIntentRef.current = true;
      resumeAfterSourceSwitchRef.current = true;
      setData(refreshed);
      setSource(first);
      setSourceRetryKey((key) => key + 1);
      setPlaybackMessage("Fresh video sources loaded. Resuming playback…");
    } catch {
      if (
        activeEpisodeUrl.current === episodeUrl &&
        dataEpisodeUrl.current === episodeUrl &&
        sourceSelectionVersionRef.current === selectionVersion
      ) {
        playbackIntentRef.current = false;
        resumeAfterSourceSwitchRef.current = false;
        setBuffering(false);
        setPlaybackMessage("Could not refresh video sources. Select a quality or try again later.");
      }
    } finally {
      if (activeEpisodeUrl.current === episodeUrl) sourceRefreshInFlightRef.current = false;
    }
  }, [data, clearStalledTimer]);

  useEffect(() => {
    const node = video.current;
    if (!node || !current) return;

    const episodeChanged = videoEpisodeUrl.current !== url;
    const wasPlaying = episodeChanged
      ? autoplayEpisodeRef.current
      : resumeAfterSourceSwitchRef.current || playbackIntentRef.current || !node.paused;
    const at = episodeChanged ? 0 : (pendingRefreshPositionRef.current ?? sourceSwitchTimeRef.current);
    pendingRefreshPositionRef.current = null;
    sourceSwitchTimeRef.current = at;
    progressCheckpoint.current.reset(at);
    activeSourceRef.current = source;
    // Buffer progress belongs to one source attempt, even when the same quality index is retried.
    lastBufferedEndRef.current = 0;
    lastBufferedSourceRef.current = -1;
    resumeAfterSourceSwitchRef.current = false;
    clearStalledTimer();

    if (pendingSourceResumeRef.current) {
      node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }

    activeSourceUrlRef.current = "";
    if (episodeChanged) {
      node.pause();
      node.removeAttribute("src");
      node.load();
      videoEpisodeUrl.current = url;
    } else {
      node.pause();
    }

    node.src = current.src;
    activeSourceUrlRef.current = node.src;
    if (at > 0 || wasPlaying) {
      const resumeSource = () => {
        pendingSourceResumeRef.current = null;
        if (at > 0) node.currentTime = at;
        progressCheckpoint.current.reset(node.currentTime);
        if (wasPlaying) requestPlay(node);
      };
      pendingSourceResumeRef.current = resumeSource;
      node.addEventListener("loadedmetadata", resumeSource, { once: true });
    }
    node.load();
    setBuffering(true);

    return () => {
      // The video element is replaced per source attempt to isolate queued media events.
      // Preserve the old element's position so the new source can resume at the same point.
      if (videoEpisodeUrl.current === url) {
        sourceSwitchTimeRef.current = node.currentTime;
      }
    };
  }, [current, source, url, sourceRetryKey, requestPlay, clearStalledTimer]);

  useEffect(() => {
    const node = video.current;
    if (!node) return;
    const isCurrentSource = (requireSelected = false) =>
      isCurrentMediaSourceEvent(video.current, node, activeSourceUrlRef.current, requireSelected);
    const onMeta = () => {
      if (!isCurrentSource(true)) return;
      const total = Number.isFinite(node.duration) ? node.duration : 0;
      setDuration(total);
      if (resumeAppliedForUrl.current !== url) {
        const resume = progressFor(url);
        if (shouldResumeEpisode(resume, total)) node.currentTime = resume;
        resumeAppliedForUrl.current = url;
      }
      progressCheckpoint.current.reset(node.currentTime);
    };
    const onDuration = () => {
      if (!isCurrentSource(true)) return;
      setDuration(Number.isFinite(node.duration) ? node.duration : 0);
    };
    const onSeeking = () => {
      if (!isCurrentSource()) return;
      progressCheckpoint.current.reset(node.currentTime);
    };
    const onSeeked = () => {
      if (!isCurrentSource()) return;
      const position = node.currentTime;
      const total = node.duration || 0;
      progressCheckpoint.current.markSaved(position);
      if (total > 0) {
        save({ url, name: "", anime: "", image: "", time: position, duration: total, at: Date.now() });
      }
    };
    const onTime = () => {
      if (!isCurrentSource(true)) return;
      const second = Math.floor(node.currentTime);
      if (second !== lastUiTimeSecond.current) {
        lastUiTimeSecond.current = second;
        setTime(node.currentTime);
      }
      const total = node.duration || 0;
      if (total && progressCheckpoint.current.shouldSave(node.currentTime, node.seeking)) {
        progressCheckpoint.current.markSaved(node.currentTime);
        save({ url, name: "", anime: "", image: "", time: node.currentTime, duration: total, at: Date.now() });
      }
    };
    const armStalledTimer = () => {
      if (
        stalledTimerRef.current !== null ||
        !isCurrentSource(true) ||
        node.paused ||
        !playbackIntentRef.current
      ) return;
      const stalledSource = activeSourceRef.current;
      const stalledSrc = activeSourceUrlRef.current;
      stalledTimerRef.current = window.setTimeout(() => {
        stalledTimerRef.current = null;
        if (
          activeSourceRef.current !== stalledSource ||
          activeSourceUrlRef.current !== stalledSrc ||
          !isCurrentSource(true)
        ) return;
        if (shouldFailStalledSource(
          playbackIntentRef.current,
          node.paused,
          node.readyState,
          HTMLMediaElement.HAVE_FUTURE_DATA,
        )) {
          failSource(stalledSource);
        }
      }, MEDIA_STALL_TIMEOUT_MS);
    };
    const onProgress = () => {
      if (!isCurrentSource(true)) return;
      const bufferedEnd = node.buffered.length
        ? node.buffered.end(node.buffered.length - 1)
        : 0;
      setBuffered(bufferedEnd);

      if (lastBufferedSourceRef.current !== activeSourceRef.current) {
        lastBufferedSourceRef.current = activeSourceRef.current;
        lastBufferedEndRef.current = bufferedEnd;
      } else {
        const previousBufferedEnd = lastBufferedEndRef.current;
        if (bufferedEnd < previousBufferedEnd) {
          // Seeking or reloading can move the buffered range backwards; use the new range as the baseline.
          lastBufferedEndRef.current = bufferedEnd;
        } else if (hasBufferAdvanced(previousBufferedEnd, bufferedEnd)) {
          lastBufferedEndRef.current = bufferedEnd;
          if (
            stalledTimerRef.current !== null &&
            node.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
          ) {
            // Real buffer growth means the source is still delivering data. Give it another
            // full idle window instead of failing a slow but active download.
            clearStalledTimer();
            armStalledTimer();
          }
        }
      }

      if (node.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) clearStalledTimer();
    };
    const onPlay = () => {
      if (node.paused || !isCurrentSource(true)) return;
      setPlaying(true);
      playbackIntentRef.current = true;
    };
    const onPause = () => {
      if (!node.paused || !isCurrentSource()) return;
      setPlaying(false);
      const total = node.duration || 0;
      if (total > 0) {
        progressCheckpoint.current.markSaved(node.currentTime);
        save({ url, name: "", anime: "", image: "", time: node.currentTime, duration: total, at: Date.now() });
      }
      clearStalledTimer();
    };
    const onWait = () => {
      if (!isCurrentSource(true)) return;
      setBuffering(true);
      armStalledTimer();
    };
    const onReady = () => {
      if (!isCurrentSource(true)) return;
      setBuffering(false);
      clearStalledTimer();
      setPlaybackMessage((message) => message === "This source failed. Trying another quality…" ? "" : message);
    };
    const onPlaying = () => {
      if (!isCurrentSource(true)) return;
      setBuffering(false);
      setPlaybackMessage("");
      playbackIntentRef.current = true;
      clearStalledTimer();
    };
    const onStalled = () => {
      if (!isCurrentSource(true)) return;
      setBuffering(true);
      armStalledTimer();
    };
    const onError = () => {
      if (!isCurrentSource() || !node.error) return;
      clearStalledTimer();

      if (!isFatalMediaError(node.error.code)) {
        // MEDIA_ERR_ABORTED is an interrupted fetch, not proof that this quality is unusable.
        if (!node.paused || playbackIntentRef.current) {
          playbackIntentRef.current = false;
          resumeAfterSourceSwitchRef.current = false;
          setPlaying(false);
          setBuffering(false);
          setPlaybackMessage("Playback was interrupted. Select this quality again to retry.");
        }
        return;
      }

      const failureKind = isRetryableMediaFailure(node.error.code, node.error.message) ? "network" : "other";
      failSource(activeSourceRef.current, failureKind);
    };
    const onAbort = () => {
      if (!isCurrentSource(true)) return;
      clearStalledTimer();

      // The media "abort" event is not a media error. Never mark a quality Failed from it.
      if (node.paused && !playbackIntentRef.current) return;
      playbackIntentRef.current = false;
      resumeAfterSourceSwitchRef.current = false;
      setPlaying(false);
      setBuffering(false);
      setPlaybackMessage("Playback was interrupted. Select this quality again to retry.");
    };
    const onEnd = () => {
      if (!isCurrentSource(true) || !node.ended) return;
      setPlaying(false);
      playbackIntentRef.current = false;
      const total = node.duration || node.currentTime;
      progressCheckpoint.current.markSaved(total);
      save({ url, name: "", anime: "", image: "", time: total, duration: total, at: Date.now() });
    };
    const onVolume = () => {
      if (!isCurrentSource()) return;
      setVolume(node.volume);
      setMuted(node.muted);
      try {
        localStorage.setItem("a3:volume", String(node.volume));
      } catch {
        // Storage can be unavailable in restricted WebView contexts.
      }
    };
    node.addEventListener("loadedmetadata", onMeta);
    node.addEventListener("durationchange", onDuration);
    node.addEventListener("seeking", onSeeking);
    node.addEventListener("seeked", onSeeked);
    node.addEventListener("timeupdate", onTime);
    node.addEventListener("progress", onProgress);
    node.addEventListener("play", onPlay);
    node.addEventListener("pause", onPause);
    node.addEventListener("waiting", onWait);
    node.addEventListener("playing", onPlaying);
    node.addEventListener("canplay", onReady);
    node.addEventListener("stalled", onStalled);
    node.addEventListener("error", onError);
    node.addEventListener("abort", onAbort);
    node.addEventListener("ended", onEnd);
    node.addEventListener("volumechange", onVolume);
    return () => {
      node.removeEventListener("loadedmetadata", onMeta);
      node.removeEventListener("durationchange", onDuration);
      node.removeEventListener("seeking", onSeeking);
      node.removeEventListener("seeked", onSeeked);
      node.removeEventListener("timeupdate", onTime);
      node.removeEventListener("progress", onProgress);
      node.removeEventListener("play", onPlay);
      node.removeEventListener("pause", onPause);
      node.removeEventListener("waiting", onWait);
      node.removeEventListener("playing", onPlaying);
      node.removeEventListener("canplay", onReady);
      node.removeEventListener("stalled", onStalled);
      node.removeEventListener("error", onError);
      node.removeEventListener("abort", onAbort);
      node.removeEventListener("ended", onEnd);
      node.removeEventListener("volumechange", onVolume);
      clearStalledTimer();
    };
  }, [url, source, sourceRetryKey, save, failSource, clearStalledTimer]);

  const toggle = useCallback(() => {
    const node = video.current;
    if (!node) return;
    if (node.ended) {
      node.currentTime = 0;
      requestPlay(node);
    } else if (node.paused) {
      if (sourceRefreshNeededRef.current && !sourceRefreshAttemptedRef.current) {
        void refreshEpisodeSources();
      } else if (failedSourcesRef.current.has(activeSourceRef.current)) {
        const failed = new Set(failedSourcesRef.current);
        failed.delete(activeSourceRef.current);
        failedSourcesRef.current = failed;
        setFailedSources(Array.from(failed));
        playbackIntentRef.current = true;
        resumeAfterSourceSwitchRef.current = true;
        setPlaybackMessage("Retrying video source…");
        setBuffering(true);
        setSourceRetryKey((key) => key + 1);
      } else {
        requestPlay(node);
      }
    } else {
      playbackIntentRef.current = false;
      node.pause();
    }
  }, [requestPlay, refreshEpisodeSources]);

  const seekBy = useCallback((delta: number) => {
    const node = video.current;
    if (node) node.currentTime = Math.min(Math.max(0, node.currentTime + delta), node.duration || 0);
  }, []);

  const syncVolume = useCallback(() => {
    const node = video.current;
    if (!node) return;
    setVolume(node.volume);
    setMuted(node.muted);
    try {
      localStorage.setItem("a3:volume", String(node.volume));
    } catch {
      // Storage can be unavailable in restricted WebView contexts.
    }
  }, []);

  useEffect(() => {
    const node = video.current;
    if (!node) return;
    node.volume = volume;
    node.muted = muted;
  }, [source, sourceRetryKey, volume, muted]);

  useEffect(() => {
    const node = video.current;
    setPipSupported(Boolean(
      document.pictureInPictureEnabled &&
      node &&
      typeof node.requestPictureInPicture === "function"
    ));
  }, []);

  // Next is based on the actual media duration, never on external AniSkip ED metadata.
  const nextAt = Math.max(0, duration - 20);
  const ready = duration > 30;
  const showNext = Boolean(next) && ready && (time >= nextAt || (!playing && time >= duration - 0.5));
  const skipNow = ranges.find((range) => time >= range.start && time < range.end);
  // Reveal controls immediately; an open settings menu suspends both idle timers.
  const wake = useCallback((force = false, pointerActivity = true) => {
    if (latestLocked.current && !force) return;
    if (pointerActivity) {
      setCursorHidden(false);
      if (cursorIdle.current !== null) window.clearTimeout(cursorIdle.current);
      cursorIdle.current = null;
      if (!latestMenu.current && !video.current?.paused) {
        cursorIdle.current = window.setTimeout(() => {
          cursorIdle.current = null;
          if (!video.current?.paused && !latestLocked.current && !latestMenu.current) setCursorHidden(true);
        }, 2500);
      }
    }
    if (idle.current !== null) window.clearTimeout(idle.current);
    idle.current = null;
    setHidden(false);
    if (latestMenu.current) return;
    if (!video.current?.paused) {
      idle.current = window.setTimeout(() => {
        idle.current = null;
        if (!video.current?.paused && !latestLocked.current && !latestMenu.current) {
          setHidden(true);
          setMenu(false);
        }
      }, 2500);
    }
  }, []);

  const lockControls = () => {
    if (idle.current !== null) window.clearTimeout(idle.current);
    if (cursorIdle.current !== null) window.clearTimeout(cursorIdle.current);
    idle.current = null;
    cursorIdle.current = null;
    latestLocked.current = true;
    setCursorHidden(false);
    setLocked(true);
    setHidden(true);
    setMenu(false);
  };

  const unlockControls = () => {
    latestLocked.current = false;
    setLocked(false);
    wake(true);
  };

  useEffect(() => {
    if (playing && !menu) {
      wake();
    } else {
      if (idle.current !== null) window.clearTimeout(idle.current);
      if (cursorIdle.current !== null) window.clearTimeout(cursorIdle.current);
      idle.current = null;
      cursorIdle.current = null;
      setHidden(false);
      setCursorHidden(false);
    }
    return () => {
      if (idle.current !== null) window.clearTimeout(idle.current);
      if (cursorIdle.current !== null) window.clearTimeout(cursorIdle.current);
      idle.current = null;
      cursorIdle.current = null;
    };
  }, [playing, menu, wake]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        latestLocked.current ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest(
            "input, textarea, select, button, a[href], summary, " +
            "[contenteditable]:not([contenteditable='false']), " +
            "[tabindex]:not([tabindex='-1']), " +
            "[role='button'], [role='link'], [role='menuitem'], [role='slider'], " +
            "[role='checkbox'], [role='radio'], [role='switch'], [role='tab'], " +
            "[role='option'], [role='combobox'], [role='textbox']"
          ))
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === " " || key === "k") {
        if (event.repeat) return;
        event.preventDefault();
        toggle();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        seekBy(-5);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        seekBy(5);
      } else if (key === "f") {
        if (event.repeat) return;
        event.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          void wrap.current?.requestFullscreen().catch(() => {});
        }
      } else if (key === "m") {
        if (event.repeat) return;
        event.preventDefault();
        if (video.current) video.current.muted = !video.current.muted;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seekBy, toggle]);

  useEffect(() => {
    const onFull = () => {
      const active = Boolean(document.fullscreenElement);
      setFullscreen(active);
      // The webview reports its fullscreen element through Tauri; repeat it here
      // so the native window always follows, not just the DOM element.
      if (IS_DESKTOP) void getCurrentWindow().setFullscreen(active).catch(() => {});
    };
    document.addEventListener("fullscreenchange", onFull);
    return () => document.removeEventListener("fullscreenchange", onFull);
  }, []);

  // Keep Android immersive mode active for the whole fullscreen session.
  // In-player controls can wake independently without showing native system bars.
  // The bridge is only injected by Android; browser and desktop builds ignore it.
  useEffect(() => {
    window.Anime3rbAndroid?.setPlayerUiState(fullscreen);
  }, [fullscreen]);

  // Keep the Android display awake only while the media element is playing.
  useEffect(() => {
    window.Anime3rbAndroid?.setPlayerPlaybackActive(playing);
  }, [playing]);

  useEffect(() => () => {
    window.Anime3rbAndroid?.setPlayerUiState(false);
    window.Anime3rbAndroid?.setPlayerPlaybackActive(false);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !settingsRoot.current?.contains(event.target)) {
        setMenu(false);
        setSettingsPage("main");
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(false);
        setSettingsPage("main");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menu]);

  const hoverCue = useMemo(() => {
    if (!hover || !cues.length) return null;
    return cues.find((cue) => hover.time >= cue.start && hover.time < cue.end) || null;
  }, [hover, cues]);

  const seekWidth = bar.current?.clientWidth ?? 0;
  const playedPercent = duration > 0 ? (time / duration) * 100 : 0;
  const bufferedPercent = duration > 0 && buffered > 0
    ? (buffered / duration) * 100
    : playedPercent;
  const hoverHalfWidth = Math.min((hoverCue?.w ?? 40) / 2, seekWidth / 2);
  const hoverLeft = hover && seekWidth
    ? Math.min(Math.max(hover.x, hoverHalfWidth), seekWidth - hoverHalfWidth)
    : hover?.x ?? 0;
  const nowLeft = seekWidth
    ? Math.min(Math.max((duration ? time / duration : 0) * seekWidth, 20), seekWidth - 20)
    : 0;

  const nextCue = useMemo(() => {
    if (!cues.length || !ready) return null;
    const at = Math.min(duration - 1, nextAt + 3);
    return cues.find((cue) => at >= cue.start && at < cue.end) || cues[cues.length - 1];
  }, [cues, ready, duration, nextAt]);

  const frameStyle = (cue: Cue, width: number, height: number) => {
    const scale = Math.max(width / cue.w, height / cue.h);
    return {
      width: `${cue.w}px`,
      height: `${cue.h}px`,
      backgroundImage: `url("${cue.file}")`,
      backgroundPosition: `-${cue.x}px -${cue.y}px`,
      transform: `translate(${(width - cue.w * scale) / 2}px, ${(height - cue.h * scale) / 2}px) scale(${scale})`,
    } as const;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (latestLocked.current) return;
    pointerType.current = event.pointerType;
    // Pointer activity reveals the control bar immediately on every device.
    wake();
    if (event.pointerType !== "touch") return;

    // A new tap cancels the pending single-tap toggle from the previous tap.
    if (tapTimer.current !== null) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }

    const target = event.target as HTMLElement;
    // Real controls should keep their native button/range behavior and must not
    // count as one half of a video-surface double tap.
    if (target.closest("button, input, .seek, .panel")) {
      tapCandidate.current = null;
      lastTouch.current = null;
      touchGesture.current = null;
      return;
    }

    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const side = event.clientX < rect.left + rect.width / 2 ? "left" : "right";
    tapCandidate.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      side,
      moved: false,
    };
    touchGesture.current = side === "right"
      ? { pointerId: event.pointerId, startY: event.clientY, startVolume: video.current?.volume ?? volume, active: false }
      : null;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (latestLocked.current) return;

    const tap = tapCandidate.current;
    if (tap?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY) > 8) {
      tap.moved = true;
    }

    const gesture = touchGesture.current;
    if (event.pointerType === "touch" && gesture?.pointerId === event.pointerId && !locked) {
      const delta = gesture.startY - event.clientY;
      if (Math.abs(delta) > 8) gesture.active = true;
      if (gesture.active && wrap.current) {
        lastTouch.current = null;
        const node = video.current;
        if (node) {
          node.volume = Math.min(1, Math.max(0, gesture.startVolume + delta / wrap.current.clientHeight));
          node.muted = node.volume === 0;
          syncVolume();
        }
        return;
      }
    }
    wake();
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = touchGesture.current;
    if (gesture?.pointerId === event.pointerId) touchGesture.current = null;

    const tap = tapCandidate.current;
    if (!tap || tap.pointerId !== event.pointerId) return;
    tapCandidate.current = null;

    if (tap.moved || latestLocked.current) {
      lastTouch.current = null;
      return;
    }

    const now = Date.now();
    const previous = lastTouch.current;
    if (previous && now - previous.at <= DOUBLE_TAP_MS && previous.side === tap.side) {
      seekBy(tap.side === "left" ? -10 : 10);
      setSeekFeedback(tap.side);
      if (seekFeedbackTimer.current !== null) window.clearTimeout(seekFeedbackTimer.current);
      seekFeedbackTimer.current = window.setTimeout(() => {
        seekFeedbackTimer.current = null;
        setSeekFeedback(null);
      }, 650);
      lastTouch.current = null;
    } else {
      lastTouch.current = { at: now, side: tap.side };
      // Wait out the double-tap window so the second tap can seek instead of toggling.
      if (tapTimer.current !== null) window.clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => {
        tapTimer.current = null;
        lastTouch.current = null;
        if (!latestLocked.current) toggle();
      }, DOUBLE_TAP_MS);
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (touchGesture.current?.pointerId === event.pointerId) touchGesture.current = null;
    if (tapCandidate.current?.pointerId === event.pointerId) tapCandidate.current = null;
    if (tapTimer.current !== null) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
    lastTouch.current = null;
  };

  useEffect(() => () => {
    if (seekFeedbackTimer.current !== null) window.clearTimeout(seekFeedbackTimer.current);
    clearStalledTimer();
    if (pendingSourceResumeRef.current && video.current) {
      video.current.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (tapTimer.current !== null) window.clearTimeout(tapTimer.current);
  }, [clearStalledTimer]);

  // Do not force focus onto the entire player after a touch.
  // The window-level keyboard handler already supports player shortcuts,
  // and focusing this large container triggers Android WebView focus feedback.

  return (
    <div
      ref={wrap}
      className={`player${playing ? " is-playing" : ""}${hidden ? " hide" : ""}${cursorHidden ? " cursor-hidden" : ""}${buffering ? " is-buffering" : ""}${theater ? " theater" : ""}${menu ? " has-open-menu" : ""}${locked ? " is-locked" : ""}`}
      tabIndex={-1}
      onFocusCapture={() => wake()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
    >
      {ambient && (
        <canvas ref={glow} className="ambient-glow" width={32} height={18} aria-hidden="true" />
      )}
      <video
        key={`${url}:${source}:${sourceRetryKey}`}
        ref={video}
        playsInline
        poster={data?.poster}
        onClick={() => {
          if (!latestLocked.current && pointerType.current !== "touch") toggle();
        }}
      />

      {error && <div className="player-error">{error}</div>}
      {playbackMessage && <div className="player-error player-message" role="status">{playbackMessage}</div>}
      {!data && !error && <div className="spinner is-visible" />}
      {data && buffering && <div className="spinner" />}
      {seekFeedback && (
        <div
          className={`seek-feedback is-${seekFeedback}`}
          role="status"
          aria-label={seekFeedback === "left" ? "Back 10 seconds" : "Forward 10 seconds"}
        >
          <Icon name={seekFeedback === "left" ? "rewind-back-10" : "rewind-forward-10"} size={30} />
          <span>{seekFeedback === "left" ? "−10s" : "+10s"}</span>
        </div>
      )}

      <button
        className="center"
        type="button"
        onClick={toggle}
        aria-label={ended ? "Replay" : playing ? "Pause" : "Play"}
      >
        <Icon name={playing ? "pause" : ended ? "refresh" : "play"} size={26} />
      </button>

      <div className="controls" data-bar>
        <div className="pills" dir="ltr">
          <button
            className="pill skip"
            type="button"
            hidden={!skipNow}
            onClick={() => {
              if (!latestLocked.current && skipNow && video.current) {
                video.current.currentTime = skipNow.end;
              }
            }}
          >
            <Icon name="skip-next" size={18} />
            <span>Skip</span>
          </button>
          <button
            className="pill next"
            type="button"
            hidden={!showNext}
            onClick={() => {
              if (!latestLocked.current && next) onNext(next);
            }}
            title={next?.name}
          >
            {nextCue && (
              <span className="thumb">
                <i style={frameStyle(nextCue, 112, 30)} />
              </span>
            )}
            <span className="next-label">
              <Icon name="skip-next" size={18} />
              <span className="next-text">Next {next?.number}</span>
            </span>
          </button>
        </div>

        <div
          className="seek-wrap"
          dir="ltr"
          ref={bar}
          onPointerMove={(event) => {
            if (!cues.length) void ensureCues();
            const rect = event.currentTarget.getBoundingClientRect();
            if (!rect.width) return;
            const ratio = Math.min(Math.max(0, (event.clientX - rect.left) / rect.width), 1);
            setHover({ x: ratio * rect.width, time: ratio * duration });
          }}
          onPointerLeave={() => setHover(null)}
        >
          <input
            className="seek"
            type="range"
            dir="ltr"
            min="0"
            max={duration || 0}
            step="0.1"
            value={Math.min(time, duration || 0)}
            aria-label="Seek"
            aria-valuetext={formatTime(time) + " of " + formatTime(duration)}
            onChange={(event) => {
              const node = video.current;
              const targetTime = Number(event.currentTarget.value);
              if (!node || latestLocked.current || !Number.isFinite(targetTime)) return;
              node.currentTime = targetTime;
              setTime(targetTime);
            }}
          />
          <div className="chapters" aria-hidden="true">
            <i
              style={{
                background:
                  "linear-gradient(to right, #2563eb 0 " + playedPercent + "%, " +
                  "rgba(255, 255, 255, .4) " + playedPercent + "% " + bufferedPercent + "%, " +
                  "rgba(255, 255, 255, .18) " + bufferedPercent + "% 100%)",
              }}
            />
          </div>
          {hover && hoverCue && (
            <div className="hover-frame" style={{ left: hoverLeft }} aria-hidden="true">
              <div className="crop" style={{ width: hoverCue.w, height: hoverCue.h }}>
                <i style={frameStyle(hoverCue, hoverCue.w, hoverCue.h)} />
                <span className="preview-time">{formatTime(hover.time)}</span>
              </div>
            </div>
          )}
          {hover && (
            <div className="now-chip" style={{ left: nowLeft }} aria-hidden="true">
              {formatTime(time)}
            </div>
          )}
        </div>

        <div className="row" dir="ltr">
          <button
            className="btn"
            type="button"
            onClick={toggle}
            aria-label={ended ? "Replay" : playing ? "Pause" : "Play"}
          >
            <Icon name={playing ? "pause" : ended ? "refresh" : "play"} />
          </button>
          <button className="btn" type="button" onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
            <Icon name="rewind-back-10" />
          </button>
          <button className="btn" type="button" onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
            <Icon name="rewind-forward-10" />
          </button>
          <div className="volume-wrap">
            <button
              className="btn"
              type="button"
              onClick={() => {
                const node = video.current;
                if (!node) return;
                node.muted = !node.muted;
                syncVolume();
              }}
              aria-label="Mute"
              aria-pressed={muted}
            >
              <Icon name={muted || volume === 0 ? "volume-mute" : "volume"} />
            </button>
            <input
              className="volume"
              type="range"
              dir="ltr"
              min="0"
              max="1"
              step="0.01"
              value={muted ? 0 : volume}
              style={{ "--volume-progress": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
              aria-label="Volume"
              title={`Volume ${Math.round(volume * 100)}%`}
              onChange={(event) => {
                const node = video.current;
                if (!node) return;
                node.volume = Number(event.currentTarget.value);
                node.muted = node.volume === 0;
                syncVolume();
              }}
            />
          </div>
          <span className="time">
            {formatTime(time)} / {formatTime(duration)}
          </span>
          <span className="grow" />
          <button
            className="btn theater-toggle"
            type="button"
            onClick={() => setTheater(!theater)}
            aria-label="Theater mode"
            aria-pressed={theater}
          >
            <Icon name="cinema" />
          </button>
          <button
            className="btn"
            type="button"
            disabled={!pipSupported}
            title={pipSupported ? "Picture in picture" : "Picture-in-picture is unavailable"}
            onClick={async () => {
              const node = video.current;
              if (!node || !pipSupported) return;
              try {
                if (document.pictureInPictureElement) await document.exitPictureInPicture();
                else await node.requestPictureInPicture();
              } catch {
                setMenu(false);
              }
            }}
            aria-label="Picture in picture"
          >
            <Icon name="pip" />
          </button>
          <div className="settings" ref={settingsRoot}>
            <button
              className="btn"
              type="button"
              onClick={() => {
                setSettingsPage("main");
                setMenu(!menu);
              }}
              aria-label="Settings"
              aria-haspopup="dialog"
              aria-expanded={menu}
            >
              <Icon name="settings" />
            </button>
            <div
              className="panel"
              role="dialog"
              aria-label={settingsPage === "quality" ? "Quality settings" : "Player settings"}
              hidden={!menu}
            >
              {settingsPage === "main" ? (
                <>
                  <button
                    className="option cinematic-option"
                    type="button"
                    role="switch"
                    aria-label="Cinematic light"
                    aria-checked={ambient}
                    onClick={() => {
                      const next = !ambient;
                      setAmbient(next);
                      writeAmbientPreference(next);
                    }}
                  >
                    <span>Cinematic light</span>
                    <span className={`toggle-switch${ambient ? " is-on" : ""}`} aria-hidden="true">
                      <span className="toggle-switch-thumb" />
                    </span>
                  </button>
                  <button
                    className="option settings-navigation"
                    type="button"
                    onClick={() => setSettingsPage("quality")}
                    aria-label="Open quality settings"
                  >
                    <span>Quality</span>
                    <Icon name="arrowRight" size={16} />
                  </button>
                </>
              ) : (
                <>
                  <div className="panel-header">
                    <button
                      className="panel-back"
                      type="button"
                      onClick={() => setSettingsPage("main")}
                      aria-label="Back to settings"
                    >
                      <Icon name="arrowRight" size={16} />
                    </button>
                    <span className="panel-title">Quality</span>
                  </div>
                  {data?.sources.length ? data.sources.map((item, index) => (
                <button
                  key={item.src}
                  className={`option${index === source ? " is-selected" : ""}${item.premium ? " is-premium" : ""}${failedSources.includes(index) ? " is-failed" : ""}`}
                  type="button"
                  onClick={() => {
                    sourceSelectionVersionRef.current += 1;
                    if (sourceRefreshInFlightRef.current) sourceRefreshAttemptedRef.current = false;
                    sourceRefreshNeededRef.current = false;
                    const node = video.current;
                    resumeAfterSourceSwitchRef.current = playbackIntentRef.current || Boolean(node && !node.paused);
                    const failed = new Set(failedSourcesRef.current);
                    failed.delete(index);
                    failedSourcesRef.current = failed;
                    setFailedSources(Array.from(failed));
                    sourceOrderRef.current = [
                      index,
                      ...preferredSourceOrder(data?.sources ?? [], /Android/i.test(navigator.userAgent || "")).filter((candidate) => candidate !== index),
                    ];
                    setPlaybackMessage("");
                    setBuffering(true);
                    setSource(index);
                    if (index === source) setSourceRetryKey((key) => key + 1);
                    setMenu(false);
                    setSettingsPage("main");
                  }}
                >
                  <span>{item.premium && !/premium/i.test(sourceQualityLabel(item)) ? `${sourceQualityLabel(item)} Premium` : sourceQualityLabel(item)}</span>
                  {failedSources.includes(index)
                    ? <span className="option-status">Failed</span>
                    : <Icon name="check" size={16} />}
                </button>
                  )) : <span className="panel-empty">No quality sources available</span>}
                </>
              )}
            </div>
          </div>
          <button className="btn" type="button" onClick={lockControls} aria-label="Lock controls" aria-pressed={locked} title="Lock controls">
            <Icon name="lock" />
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen();
              else wrap.current?.requestFullscreen().catch(() => {});
            }}
            aria-label="Fullscreen"
          >
            <Icon name={fullscreen ? "fullscreen-exit" : "fullscreen"} />
          </button>
        </div>
      </div>
      {locked && (
        <button className="unlock" type="button" onClick={unlockControls} aria-label="Unlock controls" title="Unlock controls">
          <Icon name="unlock" size={20} />
          <span>Unlock</span>
        </button>
      )}
    </div>
  );
}
