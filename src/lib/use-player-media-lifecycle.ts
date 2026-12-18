import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { IS_MOBILE } from "./platform";
import Hls from "hls.js";
import { convertFileSrc } from "@tauri-apps/api/core";
import hlsWorkerUrl from "hls.js/dist/hls.worker.js?url";
import {
  CnoFragmentLoader,
  CnoMediaLoader,
  StreamMediaLoader,
  StreamPlaylistLoader,
  StreamFragmentLoader,
  CnoPlaylistLoader,
  isKeptStream,
  KeptFragmentLoader,
  KeptMediaLoader,
  KeptPlaylistLoader,
  needsCnoMediaProxy,
} from "./cno-media-loader";
import {
  buildHlsRequest,
  classifyPlaybackSource,
  hasPlaybackRequestOverrides,
} from "./playback-source";
import { resolvePlaybackTarget } from "./embedded-player";
import { episode as fetchEpisode, progressEntryFor, progressFor, saveProgress } from "./api";
import { FLUSH_PROGRESS_EVENT, getAccountStorage, getCurrentAccountId } from "./accounts";
import type { EpisodeData, Progress, ThumbnailData } from "./api";
import { isCurrentMediaSourceEvent, isFatalMediaError } from "./media-source-guard";
import { hasBufferAdvanced, shouldFailStalledSource, MEDIA_STALL_TIMEOUT_MS } from "./media-stall";
import { shouldResumeEpisode } from "./episode-progress.js";
import { consumeEpisodeAutoplay } from "./episode-autoplay";
import type { ProgressIdentityFields } from "./media-identity";
import { createFade, type Fade } from "./fade";
import { ProgressCheckpoint } from "./progress-checkpoint";
import { getSleepState, keepSleepVolume, sleepVolume, useSleep } from "./sleep-mode";
import {
  ANIME3RB_PROVIDER_ID,
  playbackServerIdentity,
  preferredSourceOrderForServer,
  readPreferredPlaybackServer,
  writePreferredPlaybackServer,
} from "./source-servers";
import {
  hasFreshSourceUrls,
  isRetryableMediaFailure,
  isSignedSourceUrl,
  preserveSourceOrder,
  recordSourceFailure,
  shouldRefreshSources,
} from "./source-refresh-policy";
import { isAllowedEmbeddedPlayerTarget } from "./embedded-player";
import { YouTubeMedia } from "./youtube-media";

/** Shown while falling back; cleared once the next source is ready. */
const SOURCE_FALLBACK_MESSAGE = "This source failed. Trying another server or quality…";
const PROXIED_RECONNECT_MESSAGE = "Reconnecting to the video server…";
const PROXIED_RECONNECT_ATTEMPTS = 3;

/** A URL built by `convertFileSrc(..., "stream")`: http://stream.localhost/ on Windows and Android, stream://localhost/ elsewhere. */
export function isStreamProtocolUrl(value: string | null | undefined): boolean {
  return typeof value === "string" &&
    (value.startsWith("http://stream.localhost/") || value.startsWith("https://stream.localhost/") || value.startsWith("stream://localhost/"));
}

type ProgressMeta = {
  anime: string;
  image: string;
  name: string;
  identity?: ProgressIdentityFields;
};

type PlayerMediaLifecycleOptions = {
  video: RefObject<HTMLVideoElement | null>;
  url: string;
  animeName: string;
  animeImage: string;
  episodeNumber: number;
  progressName?: string;
  progressIdentity?: ProgressIdentityFields;
  providerId?: string;
  /** The app's own controls work YouTube's episodes (YouTubeVideo), not YouTube's. */
  youtubeInApp?: boolean;
  onProgressSaved: () => void;
};

const PAUSE_FADE_MS = 140;
const PLAY_FADE_MS = 180;
const SLEEP_FADE_MS = 3000;
const SLEEP_FADE_STEP_MS = 100;

export type PlayerAudioTrack = {
  id: string;
  label: string;
  language: string;
  isDefault: boolean;
  index: number;
};

export type PlayerSubtitleTrack = {
  id: string;
  label: string;
  language: string;
  isDefault: boolean;
  index: number;
};

export type PlayerHlsLevel = {
  index: number;
  label: string;
  height: number | null;
};

/** Give renditions with the same resolution a visible distinction in the quality menu. */
export function buildPlayerHlsLevels(
  levels: readonly { height?: number | null; bitrate?: number | null }[],
): PlayerHlsLevel[] {
  const heightCounts = new Map<number, number>();
  for (const level of levels) {
    if (level.height != null && level.height > 0) {
      heightCounts.set(level.height, (heightCounts.get(level.height) ?? 0) + 1);
    }
  }

  const labels = new Set<string>();
  return levels
    .map((level, index) => {
      const height = level.height != null && level.height > 0 ? level.height : null;
      const bitrate = level.bitrate ?? 0;
      const bitrateLabel = bitrate >= 1_000_000
        ? `${(bitrate / 1_000_000).toFixed(1)} Mbps`
        : `${Math.round(bitrate / 1_000)} kbps`;
      let label = height !== null
        ? heightCounts.get(height)! > 1
          ? `${height}p · ${bitrate > 0 ? bitrateLabel : `Variant ${index + 1}`}`
          : `${height}p`
        : bitrate > 0
          ? bitrateLabel
          : `Quality ${index + 1}`;

      if (labels.has(label)) label = `${label} · Variant ${index + 1}`;
      labels.add(label);
      return { index, height, label };
    })
    .filter((level) => level.height !== null || levels.length === 1);
}

export type PlayerMediaLifecycle = {
  data: EpisodeData | null;
  current: EpisodeData["sources"][number] | undefined;
  /** `video` is a YouTube player that answers like a <video> (lib/youtube-media.ts). */
  inAppYouTube: boolean;
  error: string;
  reloadEpisode: () => void;
  playbackMessage: string;
  failedSources: number[];
  source: number;
  sourceRetryKey: number;
  time: number;
  setTime: Dispatch<SetStateAction<number>>;
  duration: number;
  playing: boolean;
  buffering: boolean;
  buffered: number;
  volume: number;
  muted: boolean;
  toggle: () => void;
  setWanted: (play: boolean) => void;
  seekBy: (delta: number) => void;
  syncVolume: () => void;
  selectSource: (index: number, preferredFallbackIndices?: readonly number[]) => void;
  isCurrentEpisode: (episodeUrl: string) => boolean;
  isLoadedEpisode: (episodeUrl: string) => boolean;
  updateArtworkForEpisode: (episodeUrl: string, artwork: Pick<ThumbnailData, "poster" | "thumbs">) => void;
  reportExternalProgress: (position: number, duration: number, forceSave?: boolean, episodeUrl?: string) => void;
  reportExternalPlaybackState: (playing: boolean) => void;
  /** Another site's player for this source failed: fall back like a direct source. */
  reportExternalFailure: (sourceIndex: number) => void;
  hlsAudioTracks: PlayerAudioTrack[];
  selectHlsAudioTrack: (index: number) => void;
  hlsSubtitleTracks: PlayerSubtitleTrack[];
  selectHlsSubtitleTrack: (index: number) => void;
  hlsLevels: PlayerHlsLevel[];
  hlsLevel: number;
  selectHlsLevel: (index: number) => void;
};

/**
 * Owns the media element, source selection/fallback, playback intent, resume
 * position, progress checkpoints, and all media listeners/timers for one Player.
 */
export function usePlayerMediaLifecycle({
  video,
  url,
  animeName,
  animeImage,
  episodeNumber,
  progressName,
  progressIdentity,
  providerId,
  youtubeInApp = false,
  onProgressSaved,
}: PlayerMediaLifecycleOptions): PlayerMediaLifecycle {
  const accountIdRef = useRef(getCurrentAccountId());
  const progressIdentityRef = useRef(progressIdentity);
  progressIdentityRef.current = progressIdentity;
  // Saves for an outgoing episode (teardown, flush) run after the props have
  // already moved to the next one, so each episode's identity and labels are
  // remembered by URL. Without this the old episode's position was stored under
  // the new episode's identity and resumed there after a restart.
  const progressMetaByUrl = useRef(new Map<string, ProgressMeta>());
  progressMetaByUrl.current.delete(url);
  progressMetaByUrl.current.set(url, {
    anime: animeName,
    image: animeImage,
    name: progressName ?? "Episode " + episodeNumber,
    identity: progressIdentity,
  });
  while (progressMetaByUrl.current.size > 8) {
    const oldest = progressMetaByUrl.current.keys().next().value;
    if (oldest === undefined) break;
    progressMetaByUrl.current.delete(oldest);
  }
  const providerIdRef = useRef(providerId);
  providerIdRef.current = providerId;
  const activeEpisodeUrl = useRef(url);
  const videoEpisodeUrl = useRef("");
  const sourceSwitchTimeRef = useRef(0);
  const autoplayEpisodeRef = useRef(false);
  const activeSourceRef = useRef(0);
  const activeSourceUrlRef = useRef("");
  const hlsRef = useRef<Hls | null>(null);
  const sourceOrderRef = useRef<number[]>([]);
  const failedSourcesRef = useRef(new Set<number>());
  const sourceFailureKindsRef = useRef(new Map<number, "network" | "other">());
  const sourceRefreshAttemptedRef = useRef(false);
  const sourceRefreshNeededRef = useRef(false);
  const sourceRefreshInFlightRef = useRef(false);
  const retrySignedSourceRef = useRef<(index: number, kind: "network" | "other") => boolean>(() => false);
  const proxiedReconnectsRef = useRef(new Map<number, number>());
  const failSourceRef = useRef<((index: number, kind: "network" | "other") => void) | null>(null);
  const sourceSelectionVersionRef = useRef(0);
  const pendingRefreshPositionRef = useRef<number | null>(null);
  const stalledTimerRef = useRef<number | null>(null);
  const lastBufferedEndRef = useRef(0);
  const lastBufferedSourceRef = useRef(-1);
  const pendingSourceResumeRef = useRef<(() => void) | null>(null);
  const resumeAfterSourceSwitchRef = useRef(false);
  const playbackIntentRef = useRef(false);
  const resumeAppliedForUrl = useRef("");
  // Where an embedded server left off, so switching back to a direct server
  // in the same episode continues there instead of restarting at 0:00.
  const embedHandoffRef = useRef<{ url: string; position: number | null; playing: boolean } | null>(null);
  const progressCheckpoint = useRef(new ProgressCheckpoint());
  const lastExternalPosition = useRef<number | null>(null);
  const lastUiTimeSecond = useRef(-1);
  const dataEpisodeUrl = useRef("");

  const [data, setData] = useState<EpisodeData | null>(null);
  const [error, setError] = useState("");
  const [playbackMessage, setPlaybackMessage] = useState("");
  const [failedSources, setFailedSources] = useState<number[]>([]);
  const [source, setSource] = useState(0);
  const [sourceRetryKey, setSourceRetryKey] = useState(0);
  const [episodeRetryKey, setEpisodeRetryKey] = useState(0);
  const reloadEpisode = useCallback(() => setEpisodeRetryKey((key) => key + 1), []);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(() => {
    try {
      const saved = getAccountStorage(accountIdRef.current).getItem("a3:volume");
      const value = saved === null ? 1 : Number(saved);
      return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
    } catch {
      return 1;
    }
  });
  const [muted, setMuted] = useState(false);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<PlayerAudioTrack[]>([]);
  const [hlsSubtitleTracks, setHlsSubtitleTracks] = useState<PlayerSubtitleTrack[]>([]);
  const [hlsLevels, setHlsLevels] = useState<PlayerHlsLevel[]>([]);
  const [hlsLevel, setHlsLevel] = useState(-1);

  activeEpisodeUrl.current = url;
  // Read by the episode-change effect, which runs before it resets playing:
  // by then video.current is already the new, paused element, so this is the
  // only record that the outgoing episode was playing.
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const current = data?.sources[source];
  const inAppYouTube = youtubeInApp && current?.target?.type === "embed" &&
    current.target.provider === "youtube" && isAllowedEmbeddedPlayerTarget(current.target);

  const sleep = useSleep();
  // What is heard: the user's own volume, or less while Sleep mode lowers it.
  // A volume set by hand counts from the same render as the new value; the
  // session hears of it right after.
  const [kept, setKept] = useState(false);
  const output = kept ? volume : sleepVolume(volume, sleep);
  const written = useRef<{ node: HTMLVideoElement; value: number; base: number; target: number } | null>(null);
  const fadeTimer = useRef<number | null>(null);

  const stopFade = useCallback(() => {
    if (fadeTimer.current !== null) window.clearInterval(fadeTimer.current);
    fadeTimer.current = null;
  }, []);

  // Play and pause move the sound under its volume for an instant, so that
  // neither cuts in or out with a click.
  const swell = useRef<Fade | null>(null);
  swell.current ??= createFade((level) => {
    const last = written.current;
    if (last) last.node.volume = last.value * level;
  });
  /** The pause that waits for its short fade. */
  const pausing = useRef<HTMLVideoElement | null>(null);

  const writeVolume = useCallback((node: HTMLVideoElement, value: number, base: number, target = value) => {
    written.current = { node, value, base, target };
    node.volume = value * swell.current!.level;
  }, []);

  const pauseSoftly = useCallback((node: HTMLVideoElement) => {
    pausing.current = node;
    const finish = () => {
      if (pausing.current !== node) return;
      pausing.current = null;
      node.pause();
      swell.current!.set(1);
    };
    if (written.current?.node !== node || node.muted || node.volume === 0) finish();
    else void swell.current!.to(0, PAUSE_FADE_MS).then(finish);
  }, []);

  /** Takes over a volume or mute that the user set on the video. */
  const syncVolume = useCallback(() => {
    const node = video.current;
    if (!node) return;
    setMuted(node.muted);
    const last = written.current;
    // The app's own writes are not a choice: Sleep mode must never save its
    // level as the user's.
    if (last?.node === node && Math.abs(node.volume - last.value * swell.current!.level) < 0.0005) return;
    const chosen = node.volume;
    written.current = null;
    swell.current!.set(1);
    node.volume = chosen;
    stopFade();
    if (getSleepState().fading) setKept(true);
    setVolume(node.volume);
    try {
      getAccountStorage(accountIdRef.current).setItem("a3:volume", String(node.volume));
    } catch {
      // Storage can be unavailable in restricted WebView contexts.
    }
  }, [stopFade, video]);

  const clearStalledTimer = useCallback(() => {
    if (stalledTimerRef.current !== null) {
      window.clearTimeout(stalledTimerRef.current);
      stalledTimerRef.current = null;
    }
  }, []);

  const save = useCallback((entry: Progress, targetUrl = url) => {
    const meta = progressMetaByUrl.current.get(targetUrl);
    if (!meta) return;
    try {
      saveProgress({
        ...entry,
        url: targetUrl,
        anime: meta.anime,
        image: meta.image,
        name: meta.name,
        ...meta.identity,
      }, accountIdRef.current);
    } catch {
      // A read-only or full store must never stop playback; saves run inside
      // media listeners and effect cleanups.
      return;
    }
    onProgressSaved();
  }, [url, onProgressSaved]);

  const reportExternalProgress = useCallback((
    position: number,
    total: number,
    forceSave = false,
    episodeUrl = url,
  ) => {
    if (
      !Number.isFinite(position) ||
      !Number.isFinite(total) ||
      position < 0 ||
      total <= 0
    ) return;

    const activeSource = data?.sources[activeSourceRef.current];
    const isLiveEmbed =
      dataEpisodeUrl.current === episodeUrl &&
      activeEpisodeUrl.current === episodeUrl &&
      episodeUrl === url &&
      activeSource !== undefined &&
      resolvePlaybackTarget(activeSource)?.type === "embed";
    // Teardown/flush saves belong to the outgoing episode and must run after
    // the active-episode ref has already moved on; live reports stay guarded.
    if (!forceSave && !isLiveEmbed) return;

    const currentTime = Math.min(position, total);
    if (isLiveEmbed) {
      setTime(currentTime);
      setDuration(total);
    }

    const previous = lastExternalPosition.current;
    lastExternalPosition.current = currentTime;
    if (isLiveEmbed && embedHandoffRef.current?.url === episodeUrl) embedHandoffRef.current.position = currentTime;
    if (
      forceSave ||
      (previous !== null && currentTime < previous) ||
      progressCheckpoint.current.shouldSave(currentTime, false)
    ) {
      progressCheckpoint.current.markSaved(currentTime);
      save({
        url: episodeUrl,
        name: "",
        anime: "",
        image: "",
        time: currentTime,
        duration: total,
        at: Date.now(),
      }, episodeUrl);
    }
  }, [data, url, save]);

  // Sign-out/account switches flush the mounted media element before the active
  // namespace changes. Saves remain pinned to the profile captured at mount.
  useEffect(() => {
    const flush = (event: Event) => {
      const detail = (event as CustomEvent<{ accountId?: string }>).detail;
      if (!detail || detail.accountId !== accountIdRef.current) return;
      const node = video.current;
      const position = node && Number.isFinite(node.currentTime)
        ? node.currentTime
        : lastExternalPosition.current;
      const total = node && Number.isFinite(node.duration) && node.duration > 0
        ? node.duration
        : duration;
      if (position !== null && total > 0 && position >= 0) {
        reportExternalProgress(position, total, true, activeEpisodeUrl.current);
      }
    };
    window.addEventListener(FLUSH_PROGRESS_EVENT, flush);
    return () => window.removeEventListener(FLUSH_PROGRESS_EVENT, flush);
  }, [duration, reportExternalProgress, video]);

  const reportExternalPlaybackState = useCallback((playing: boolean) => {
    if (embedHandoffRef.current?.url === activeEpisodeUrl.current) embedHandoffRef.current.playing = playing;
    setPlaying(playing);
    if (playing) setPlaybackMessage("");
  }, []);

  const isCurrentEpisode = useCallback((episodeUrl: string) => (
    activeEpisodeUrl.current === episodeUrl
  ), []);

  const isLoadedEpisode = useCallback((episodeUrl: string) => (
    dataEpisodeUrl.current === episodeUrl
  ), []);

  const updateArtworkForEpisode = useCallback((
    episodeUrl: string,
    artwork: Pick<ThumbnailData, "poster" | "thumbs">,
  ) => {
    if (dataEpisodeUrl.current !== episodeUrl) return;
    setData((currentData) => currentData && dataEpisodeUrl.current === episodeUrl
      ? {
          ...currentData,
          poster: artwork.poster || currentData.poster,
          thumbs: artwork.thumbs || currentData.thumbs,
        }
      : currentData);
  }, []);

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setPlaybackMessage("");
    setFailedSources([]);
    failedSourcesRef.current.clear();
    sourceFailureKindsRef.current.clear();
    proxiedReconnectsRef.current.clear();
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
    setHlsAudioTracks([]);
    setHlsSubtitleTracks([]);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setBuffering(false);
    setBuffered(0);
    videoEpisodeUrl.current = "";
    resumeAppliedForUrl.current = "";
    progressCheckpoint.current.reset(0);
    lastExternalPosition.current = null;
    lastUiTimeSecond.current = -1;
    const videoNode = video.current;
    const autoplayNext = consumeEpisodeAutoplay(url);
    autoplayEpisodeRef.current = autoplayNext || playingRef.current ||
      Boolean(videoNode && !videoNode.paused && !videoNode.ended);
    playbackIntentRef.current = autoplayEpisodeRef.current;
    resumeAfterSourceSwitchRef.current = false;
    clearStalledTimer();
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (videoNode && pendingSourceResumeRef.current) {
      videoNode.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (videoNode) {
      videoNode.pause();
      videoNode.removeAttribute("src");
      videoNode.load();
    }
    dataEpisodeUrl.current = "";
    fetchEpisode(url, providerIdRef.current)
      .then((result) => {
        if (!live) return;
        dataEpisodeUrl.current = url;
        if (!result.sources.length) {
          setError("No free video sources are available for this episode.");
          return;
        }
        const preferenceProviderId = providerIdRef.current || ANIME3RB_PROVIDER_ID;
        const preferenceContentId = progressIdentityRef.current?.mediaId ?? progressIdentityRef.current?.mediaUrl ?? url;
        const preferredServerId = readPreferredPlaybackServer(preferenceProviderId, preferenceContentId);
        const order = preferredSourceOrderForServer(
          result.sources,
          preferredServerId,
          /Android/i.test(navigator.userAgent || ""),
          preferenceProviderId,
        );
        sourceOrderRef.current = order;
        const best = order[0] ?? 0;
        activeSourceRef.current = best;
        setData(result);
        setSource(best);
      })
      .catch(() => live && setError("Could not load this episode. Check your connection and try again."));
    return () => {
      live = false;
    };
  }, [url, providerId, clearStalledTimer, video, episodeRetryKey]);

  const selectHlsAudioTrack = useCallback((index: number) => {
    const activeHls = hlsRef.current;
    if (!activeHls || index < 0 || index >= activeHls.audioTracks.length) return;
    activeHls.audioTrack = index;
  }, []);

  const selectHlsSubtitleTrack = useCallback((index: number) => {
    const activeHls = hlsRef.current;
    if (!activeHls) return;
    if (index < 0 || index >= activeHls.subtitleTracks.length) {
      activeHls.subtitleTrack = -1;
      return;
    }
    activeHls.subtitleTrack = index;
  }, []);

  const selectHlsLevel = useCallback((index: number) => {
    if (video.current instanceof YouTubeMedia) {
      video.current.quality = video.current.qualities[index]?.name ?? "auto";
      setHlsLevel(index);
      return;
    }
    const activeHls = hlsRef.current;
    if (!activeHls) return;
    activeHls.currentLevel = index;
    setHlsLevel(index);
  }, [video]);

  // A file played through the app's stream protocol drops when one of its
  // byte-range requests fails upstream (a CDN backend resetting, a slow
  // mirror). The same server usually answers the next request, so the file
  // is reopened at the same position a few times before another server is
  // tried.
  const reconnectProxiedFile = useCallback((
    failedIndex: number,
    failureKind: "network" | "other",
  ): boolean => {
    const node = video.current;
    const src = activeSourceUrlRef.current;
    if (failureKind !== "network" || !node || !isStreamProtocolUrl(src)) return false;
    const attempts = proxiedReconnectsRef.current.get(failedIndex) ?? 0;
    if (attempts >= PROXIED_RECONNECT_ATTEMPTS) return false;
    proxiedReconnectsRef.current.set(failedIndex, attempts + 1);

    const position = Number.isFinite(node.currentTime) ? node.currentTime : 0;
    const resume = playbackIntentRef.current || !node.paused;
    setBuffering(true);
    setPlaybackMessage(PROXIED_RECONNECT_MESSAGE);
    const restore = () => {
      if (video.current !== node || activeSourceRef.current !== failedIndex || node.src !== src) return;
      if (position > 0) node.currentTime = position;
      setPlaybackMessage("");
      if (resume) void node.play().catch(() => undefined);
    };
    node.addEventListener("loadedmetadata", restore, { once: true });
    node.src = src;
    node.load();
    return true;
  }, []);

  const failSource = useCallback((
    failedIndex: number,
    failureKind: "network" | "other" = "other",
  ) => {
    if (
      dataEpisodeUrl.current !== activeEpisodeUrl.current ||
      failedIndex !== activeSourceRef.current
    ) return;

    if (reconnectProxiedFile(failedIndex, failureKind)) return;
    if (retrySignedSourceRef.current(failedIndex, failureKind)) return;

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
      setPlaybackMessage(SOURCE_FALLBACK_MESSAGE);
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
  }, [reconnectProxiedFile]);
  failSourceRef.current = failSource;

  const reportExternalFailure = useCallback((sourceIndex: number) => {
    failSource(sourceIndex, "other");
  }, [failSource]);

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
        failSource(
          activeSourceRef.current,
          isRetryableMediaFailure(4, "", activeSourceUrlRef.current) ? "network" : "other",
        );
        return;
      }

      playbackIntentRef.current = false;
      resumeAfterSourceSwitchRef.current = false;
      setPlaying(false);
      setBuffering(false);
      setPlaybackMessage("Playback is paused. Tap Play to start.");
    });
  }, [failSource]);

  const refreshEpisodeSources = useCallback(async (
    force = false,
    retrySourceIndex?: number,
  ): Promise<boolean> => {
    const episodeUrl = activeEpisodeUrl.current;
    const previousData = data;
    const selectionVersion = sourceSelectionVersionRef.current;
    const node = video.current;
    if (
      !node ||
      !previousData ||
      dataEpisodeUrl.current !== episodeUrl ||
      (!force && sourceRefreshAttemptedRef.current) ||
      sourceRefreshInFlightRef.current
    ) return false;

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
      const refreshed = await fetchEpisode(episodeUrl, providerIdRef.current);
      if (
        activeEpisodeUrl.current !== episodeUrl ||
        dataEpisodeUrl.current !== episodeUrl ||
        sourceSelectionVersionRef.current !== selectionVersion
      ) return false;

      if (!refreshed.sources.length || !hasFreshSourceUrls(previousData.sources, refreshed.sources)) {
        setBuffering(false);
        sourceRefreshNeededRef.current = true;
        setPlaybackMessage("No fresh video URLs were returned. Select a quality or try Play again.");
        return false;
      }

      const preferenceProviderId = providerIdRef.current || ANIME3RB_PROVIDER_ID;
      const preferenceContentId = progressIdentityRef.current?.mediaId ?? progressIdentityRef.current?.mediaUrl ?? episodeUrl;
      const preferredServerId = readPreferredPlaybackServer(preferenceProviderId, preferenceContentId);
      const refreshedFallbackOrder = preferredSourceOrderForServer(
        refreshed.sources,
        preferredServerId,
        /Android/i.test(navigator.userAgent || ""),
        preferenceProviderId,
      );
      const previousOrder = retrySourceIndex === undefined
        ? sourceOrderRef.current
        : [
            retrySourceIndex,
            ...sourceOrderRef.current.filter((index) => index !== retrySourceIndex),
          ];
      const refreshedOrder = preserveSourceOrder(
        previousData.sources,
        previousOrder,
        refreshed.sources,
        refreshedFallbackOrder,
      );
      const first = refreshedOrder[0];
      if (first === undefined) {
        setBuffering(false);
        sourceRefreshNeededRef.current = true;
        setPlaybackMessage("No playable video sources were found after refreshing.");
        return false;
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
      return true;
    } catch {
      if (
        activeEpisodeUrl.current === episodeUrl &&
        dataEpisodeUrl.current === episodeUrl &&
        sourceSelectionVersionRef.current === selectionVersion
      ) {
        playbackIntentRef.current = false;
        resumeAfterSourceSwitchRef.current = false;
        setBuffering(false);
        sourceRefreshNeededRef.current = true;
        setPlaybackMessage("Could not refresh video sources. Select a quality or try again later.");
      }
      return false;
    } finally {
      if (activeEpisodeUrl.current === episodeUrl) sourceRefreshInFlightRef.current = false;
    }
  }, [data, clearStalledTimer]);

  const retrySignedSource = useCallback((
    failedIndex: number,
    failureKind: "network" | "other",
  ): boolean => {
    if (failureKind !== "network" || !isSignedSourceUrl(activeSourceUrlRef.current)) return false;
    if (sourceRefreshInFlightRef.current) return true;
    if (sourceRefreshAttemptedRef.current) return false;

    const node = video.current;
    if (!node) return false;
    resumeAfterSourceSwitchRef.current = false;
    playbackIntentRef.current = false;
    if (!node.paused) node.pause();
    setPlaying(false);
    setBuffering(true);
    setPlaybackMessage("Refreshing video source…");
    void refreshEpisodeSources(true, failedIndex).then((refreshed) => {
      if (refreshed) return;
      if (
        dataEpisodeUrl.current !== activeEpisodeUrl.current ||
        failedIndex !== activeSourceRef.current
      ) return;
      failSourceRef.current?.(failedIndex, failureKind);
    });
    return true;
  }, [refreshEpisodeSources]);
  retrySignedSourceRef.current = retrySignedSource;

  useEffect(() => {
    if (!current || dataEpisodeUrl.current !== url) return;

    // A source switch must not keep advertising tracks from the previous manifest.
    setHlsAudioTracks([]);
    setHlsSubtitleTracks([]);

    const playbackTarget = resolvePlaybackTarget(current);
    if (current.target?.type === "embed" && !inAppYouTube) {
      embedHandoffRef.current = { url, position: null, playing: false };
      activeSourceRef.current = source;
      activeSourceUrlRef.current = current.src;
      clearStalledTimer();
      sourceSwitchTimeRef.current = 0;
      pendingRefreshPositionRef.current = null;
      videoEpisodeUrl.current = "";
      lastUiTimeSecond.current = -1;
      progressCheckpoint.current.reset(0);
      lastExternalPosition.current = null;
      playbackIntentRef.current = false;
      resumeAfterSourceSwitchRef.current = false;
      setTime(0);
      setDuration(0);
      setPlaying(false);
      setBuffering(false);
      setBuffered(0);
      setPlaybackMessage("");
      return;
    }
    if (!inAppYouTube && playbackTarget?.type !== "direct") {
      setBuffering(false);
      setPlaybackMessage("This video source is invalid. Select another source.");
      return;
    }

    const node = video.current;
    if (!node) return;

    const sourceData = current;
    const handoff = embedHandoffRef.current?.url === url ? embedHandoffRef.current : null;
    embedHandoffRef.current = null;
    const episodeChanged = videoEpisodeUrl.current !== url && !handoff;
    const wasPlaying = handoff
      ? handoff.playing
      : episodeChanged
        ? autoplayEpisodeRef.current
        : resumeAfterSourceSwitchRef.current || playbackIntentRef.current || !node.paused;
    const at = handoff
      ? handoff.position ?? progressFor(url, progressIdentityRef.current)
      : episodeChanged ? 0 : (pendingRefreshPositionRef.current ?? sourceSwitchTimeRef.current);
    pendingRefreshPositionRef.current = null;
    sourceSwitchTimeRef.current = at;
    progressCheckpoint.current.reset(at);
    lastExternalPosition.current = null;
    activeSourceRef.current = source;
    lastBufferedEndRef.current = 0;
    lastBufferedSourceRef.current = -1;
    resumeAfterSourceSwitchRef.current = false;
    clearStalledTimer();

    if (pendingSourceResumeRef.current) {
      node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    activeSourceUrlRef.current = "";
    node.pause();
    node.removeAttribute("src");
    node.load();
    videoEpisodeUrl.current = url;

    setHlsLevels([]);
    setHlsLevel(-1);
    const kind = inAppYouTube ? "youtube" : classifyPlaybackSource(sourceData);
    const hasRequestOverrides = hasPlaybackRequestOverrides(sourceData);
    if (kind === "dash") {
      setBuffering(false);
      setPlaybackMessage("DASH playback is not configured for the current provider. Select another source format.");
      return;
    }
    if (kind === "matroska") {
      setBuffering(false);
      setPlaybackMessage("This WebView cannot decode Matroska (.mkv) sources. The provider must offer HLS or a browser-supported MP4/WebM stream.");
      return;
    }
    if (kind !== "hls" && hasRequestOverrides) {
      setBuffering(false);
      setPlaybackMessage("This direct video source requires request headers that the native video loader cannot apply. Select an HLS source instead.");
      return;
    }

    const resumeSource = () => {
      pendingSourceResumeRef.current = null;
      if (at > 0) node.currentTime = at;
      progressCheckpoint.current.reset(node.currentTime);
      if (wasPlaying) requestPlay(node);
    };
    if (at > 0 || wasPlaying) {
      pendingSourceResumeRef.current = resumeSource;
      node.addEventListener("loadedmetadata", resumeSource, { once: true });
    }

    let activeHlsForCleanup: Hls | null = null;
    if (kind === "hls") {
      const fetchLoaderSupported =
        typeof fetch === "function" &&
        typeof Request === "function" &&
        typeof AbortController === "function" &&
        typeof ReadableStream === "function";
      if (Hls.isSupported() && fetchLoaderSupported) {
        const proxyCnoMedia = needsCnoMediaProxy(sourceData.src);
        const proxyStream = sourceData.proxied === true;
        const activeHls = new Hls({
          workerPath: hlsWorkerUrl,
          progressive: true,
          // hls.js keeps everything already watched by default: an episode's worth of video.
          backBufferLength: IS_MOBILE ? 30 : 90,
          ...(isKeptStream(sourceData.src)
            ? {
                loader: KeptMediaLoader,
                pLoader: KeptPlaylistLoader,
                fLoader: KeptFragmentLoader,
              }
            : proxyStream
            ? {
                loader: StreamMediaLoader,
                pLoader: StreamPlaylistLoader,
                fLoader: StreamFragmentLoader,
              }
            : proxyCnoMedia
            ? {
                loader: CnoMediaLoader,
                pLoader: CnoPlaylistLoader,
                fLoader: CnoFragmentLoader,
              }
            : {
                fetchSetup: (context, initParams) => buildHlsRequest(context.url, initParams, sourceData),
              }),
        });
        activeHlsForCleanup = activeHls;
        hlsRef.current = activeHls;
        activeHls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url) return;
          setHlsAudioTracks(data.audioTracks.map((track, index) => ({
            id: String(track.id ?? index),
            label: track.name || track.lang || `Audio ${index + 1}`,
            language: track.lang || "",
            isDefault: track.default === true,
            index,
          })));
        });
        activeHls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_event, data) => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url) return;
          setHlsSubtitleTracks(data.subtitleTracks.map((track, index) => ({
            id: String(track.id ?? index),
            label: track.name || track.lang || `Subtitle ${index + 1}`,
            language: track.lang || "",
            isDefault: track.default === true,
            index,
          })));
        });
        activeHls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url) return;
          setHlsLevels(buildPlayerHlsLevels(activeHls.levels));
          setHlsLevel(activeHls.autoLevelEnabled ? -1 : activeHls.currentLevel);
        });
        activeHls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url) return;
          setHlsLevel(activeHls.autoLevelEnabled ? -1 : data.level);
        });
        activeHls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url) return;
          activeSourceUrlRef.current = node.src;
          activeHls.loadSource(sourceData.src);
        });
        activeHls.on(Hls.Events.ERROR, (_event, data) => {
          if (hlsRef.current !== activeHls || dataEpisodeUrl.current !== url || !data.fatal) return;
          const failedIndex = activeSourceRef.current;
          const hasAlternative = sourceOrderRef.current.some(
            (index) => index !== failedIndex && !failedSourcesRef.current.has(index),
          );
          failSource(failedIndex, data.type === Hls.ErrorTypes.NETWORK_ERROR ? "network" : "other");
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !hasAlternative) {
            setPlaybackMessage("This HLS stream uses a codec or container that this WebView cannot decode.");
          }
        });
        activeHls.attachMedia(node);
      } else if (
        !hasRequestOverrides &&
        Boolean(node.canPlayType("application/vnd.apple.mpegurl"))
      ) {
        // Native HLS is the fallback for WebViews with no MediaSource Extensions.
        node.src = sourceData.src;
        activeSourceUrlRef.current = node.src;
        node.load();
      } else {
        if (pendingSourceResumeRef.current) {
          node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
          pendingSourceResumeRef.current = null;
        }
        setBuffering(false);
        setPlaybackMessage(
          hasRequestOverrides
            ? "This WebView cannot apply the required HLS request headers. Its HLS engine does not support the required media loader."
            : "This WebView cannot play this HLS stream. It has no compatible HLS or MediaSource support.",
        );
        return;
      }
    } else {
      // A proxied file needs a Referer the video element cannot send; the
      // Rust `stream` protocol fetches it in byte ranges with that Referer.
      node.src = sourceData.proxied === true ? convertFileSrc(sourceData.src, "stream") : sourceData.src;
      activeSourceUrlRef.current = node.src;
      node.load();
    }
    setBuffering(true);

    return () => {
      // The resume callback belongs to this specific media node.
      if (pendingSourceResumeRef.current) {
        node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
        pendingSourceResumeRef.current = null;
      }
      if (videoEpisodeUrl.current === url) {
        // A source that failed or was replaced before its metadata loaded sits
        // at 0:00; keep the position it was asked to resume from instead, or a
        // second failure in a row restarted the episode and saved 0 over it.
        const loaded = node.readyState >= HTMLMediaElement.HAVE_METADATA;
        if (loaded) sourceSwitchTimeRef.current = node.currentTime;
        const total = Number.isFinite(node.duration) ? node.duration : 0;
        if (loaded && total > 0 && Number.isFinite(node.currentTime)) {
          progressCheckpoint.current.markSaved(node.currentTime);
          save({ url, name: "", anime: "", image: "", time: node.currentTime, duration: total, at: Date.now() });
        }
      }
      if (hlsRef.current && activeHlsForCleanup !== null && hlsRef.current === activeHlsForCleanup) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [current, source, url, sourceRetryKey, inAppYouTube, requestPlay, clearStalledTimer, video, failSource]);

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
        const savedProgress = progressEntryFor(url, progressIdentityRef.current);
        const resume = savedProgress?.time ?? progressFor(url, progressIdentityRef.current);
        if (shouldResumeEpisode(resume, total, savedProgress?.manualWatched)) node.currentTime = resume;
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
      // Whole seconds are enough for the buffer bar; a raw value re-rendered
      // the whole player on every progress event.
      setBuffered(Math.floor(bufferedEnd));

      if (lastBufferedSourceRef.current !== activeSourceRef.current) {
        lastBufferedSourceRef.current = activeSourceRef.current;
        lastBufferedEndRef.current = bufferedEnd;
      } else {
        const previousBufferedEnd = lastBufferedEndRef.current;
        if (bufferedEnd < previousBufferedEnd) {
          lastBufferedEndRef.current = bufferedEnd;
        } else if (hasBufferAdvanced(previousBufferedEnd, bufferedEnd)) {
          lastBufferedEndRef.current = bufferedEnd;
          if (
            stalledTimerRef.current !== null &&
            node.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
          ) {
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
      setPlaybackMessage((message) => message === SOURCE_FALLBACK_MESSAGE ? "" : message);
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
        if (!node.paused || playbackIntentRef.current) {
          playbackIntentRef.current = false;
          resumeAfterSourceSwitchRef.current = false;
          setPlaying(false);
          setBuffering(false);
          setPlaybackMessage("Playback was interrupted. Select this quality again to retry.");
        }
        return;
      }

      const failureKind = isRetryableMediaFailure(
        node.error.code,
        node.error.message,
        activeSourceUrlRef.current,
      ) ? "network" : "other";
      failSource(activeSourceRef.current, failureKind);
    };
    const onAbort = () => {
      if (!isCurrentSource(true)) return;
      clearStalledTimer();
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
    const saveCurrentPosition = () => {
      if (!isCurrentSource(true)) return;
      const total = node.duration || 0;
      if (!(total > 0) || !Number.isFinite(node.currentTime)) return;
      progressCheckpoint.current.markSaved(node.currentTime);
      save({ url, name: "", anime: "", image: "", time: node.currentTime, duration: total, at: Date.now() });
    };
    const onVisibility = () => {
      if (!document.hidden) return;
      saveCurrentPosition();
      // Picture in Picture exists to keep playing while the window is hidden.
      if (document.pictureInPictureElement === node) return;
      playbackIntentRef.current = false;
      resumeAfterSourceSwitchRef.current = false;
      if (!node.paused) node.pause();
    };
    const onVolume = () => {
      if (!isCurrentSource()) return;
      syncVolume();
    };
    const onQualities = () => {
      if (!(node instanceof YouTubeMedia)) return;
      setHlsLevels(node.qualities.map(({ height }, index) => ({ index, height, label: `${height}p` })));
      setHlsLevel(node.qualities.findIndex(({ name }) => name === node.quality));
    };
    node.addEventListener("qualitychange", onQualities);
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
    window.addEventListener("popstate", saveCurrentPosition);
    window.addEventListener("pagehide", saveCurrentPosition);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      node.removeEventListener("qualitychange", onQualities);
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
      window.removeEventListener("popstate", saveCurrentPosition);
      window.removeEventListener("pagehide", saveCurrentPosition);
      document.removeEventListener("visibilitychange", onVisibility);
      clearStalledTimer();
    };
  }, [url, source, sourceRetryKey, inAppYouTube, save, failSource, clearStalledTimer, video]);

  const toggle = useCallback(() => {
    const node = video.current;
    if (!node) return;
    if (node.ended) {
      node.currentTime = 0;
      requestPlay(node);
    } else if (pausing.current === node) {
      // Pressed again within the fade: it never stopped.
      pausing.current = null;
      playbackIntentRef.current = true;
      void swell.current!.to(1, PLAY_FADE_MS);
    } else if (node.paused) {
      if (sourceRefreshNeededRef.current) {
        void refreshEpisodeSources(true);
      } else if (failedSourcesRef.current.has(activeSourceRef.current)) {
        if (isSignedSourceUrl(activeSourceUrlRef.current)) {
          void refreshEpisodeSources(true, activeSourceRef.current);
          return;
        }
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
        swell.current!.set(0);
        void swell.current!.to(1, PLAY_FADE_MS);
        requestPlay(node);
      }
    } else {
      playbackIntentRef.current = false;
      pauseSoftly(node);
    }
  }, [requestPlay, refreshEpisodeSources, pauseSoftly]);

  /** For a key that says play or pause, rather than one that does both. */
  const setWanted = useCallback((play: boolean) => {
    const node = video.current;
    if (node && play === (node.paused || pausing.current === node)) toggle();
  }, [toggle, video]);

  const selectSource = useCallback((index: number, preferredFallbackIndices: readonly number[] = []) => {
    if (!data?.sources[index]) return;
    sourceSelectionVersionRef.current += 1;
    if (sourceRefreshInFlightRef.current) sourceRefreshAttemptedRef.current = false;
    sourceRefreshNeededRef.current = false;
    const node = video.current;
    resumeAfterSourceSwitchRef.current = playbackIntentRef.current || Boolean(node && !node.paused);
    const failed = new Set(failedSourcesRef.current);
    failed.delete(index);
    failedSourcesRef.current = failed;
    setFailedSources(Array.from(failed));
    const preferenceProviderId = providerIdRef.current || ANIME3RB_PROVIDER_ID;
    const preferenceContentId = progressIdentityRef.current?.mediaId ?? progressIdentityRef.current?.mediaUrl ?? url;
    const selectedServer = playbackServerIdentity(data.sources[index], preferenceProviderId);
    if (selectedServer) {
      writePreferredPlaybackServer(selectedServer.providerId, preferenceContentId, selectedServer.serverId);
    }
    const fallbackOrder = [
      ...preferredFallbackIndices,
      ...preferredSourceOrderForServer(
        data.sources,
        selectedServer?.serverId ?? readPreferredPlaybackServer(preferenceProviderId, preferenceContentId),
        /Android/i.test(navigator.userAgent || ""),
        selectedServer?.providerId ?? preferenceProviderId,
      ),
    ];
    const orderedSources = [index];
    const seenSources = new Set(orderedSources);
    for (const candidate of fallbackOrder) {
      if (
        !Number.isInteger(candidate) ||
        candidate < 0 ||
        candidate >= data.sources.length ||
        seenSources.has(candidate)
      ) continue;
      seenSources.add(candidate);
      orderedSources.push(candidate);
    }
    sourceOrderRef.current = orderedSources;
    setPlaybackMessage("");
    setBuffering(true);
    setSource(index);
    if (index === source) setSourceRetryKey((key) => key + 1);
  }, [data, source]);

  const seekBy = useCallback((delta: number) => {
    const node = video.current;
    if (!node || !Number.isFinite(node.duration) || node.duration <= 0) return;
    node.currentTime = Math.min(Math.max(0, node.currentTime + delta), node.duration);
  }, []);

  useEffect(() => {
    const node = video.current;
    if (!node) return;
    node.muted = muted;
    const last = written.current;
    // Each episode mounts a new <video>, which starts at full volume.
    if (last?.node !== node || last.base !== volume) {
      stopFade();
      writeVolume(node, output, volume);
      return;
    }
    if (last.target === output) {
      // A source change can reset the element in the middle of a fade.
      if (fadeTimer.current === null) writeVolume(node, output, volume);
      return;
    }
    // Only Sleep mode moves the volume under an unchanged setting, so it
    // moves slowly.
    stopFade();
    last.target = output;
    const from = node.volume;
    const steps = Math.abs(output - from) > 0.03 ? SLEEP_FADE_MS / SLEEP_FADE_STEP_MS : 1;
    let step = 0;
    const move = () => {
      step += 1;
      writeVolume(node, step >= steps ? output : from + (output - from) * (step / steps), volume, output);
      if (step >= steps) stopFade();
    };
    move();
    if (step < steps) fadeTimer.current = window.setInterval(move, SLEEP_FADE_STEP_MS);
  }, [url, source, sourceRetryKey, inAppYouTube, volume, output, muted, video, stopFade, writeVolume]);

  useEffect(() => () => {
    stopFade();
    swell.current!.set(1);
  }, [stopFade]);

  useEffect(() => {
    if (!kept) return;
    if (sleep.fading) keepSleepVolume();
    else setKept(false);
  }, [kept, sleep.fading]);

  useEffect(() => () => {
    clearStalledTimer();
    const node = video.current;
    if (node && pendingSourceResumeRef.current) {
      node.removeEventListener("loadedmetadata", pendingSourceResumeRef.current);
      pendingSourceResumeRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, [clearStalledTimer, video]);

  return {
    data,
    current,
    inAppYouTube,
    error,
    reloadEpisode,
    playbackMessage,
    failedSources,
    source,
    sourceRetryKey,
    time,
    setTime,
    duration,
    playing,
    buffering,
    buffered,
    volume: output,
    muted,
    toggle,
    setWanted,
    seekBy,
    syncVolume,
    selectSource,
    isCurrentEpisode,
    isLoadedEpisode,
    updateArtworkForEpisode,
    reportExternalProgress,
    reportExternalPlaybackState,
    reportExternalFailure,
    hlsAudioTracks,
    selectHlsAudioTrack,
    hlsSubtitleTracks,
    selectHlsSubtitleTrack,
    hlsLevels,
    hlsLevel,
    selectHlsLevel,
  };
}
