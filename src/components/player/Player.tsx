import type React from "react";
import { ToggleSwitch } from "../../ui/ToggleSwitch";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Cue,
  Episode,
  type AutoSkipRange,
  formatTime,
  loadCues,
  loadSubtitleTrack,
  progressEntryFor,
  thumbnailInfo,
  skips as fetchSkips,
} from "../../lib/api";
import { keepTabInside, usePressOutside } from "../../ui/focus";
import {
  BACK_DISMISSAL_PRIORITY,
  dismissTopmostBackDismissal,
  registerBackDismissal,
} from "../../lib/navigation-history";
import { Icon } from "../../ui/Icon";
import { ContextMenu, contextMenuPoint, type ContextMenuPoint } from "../../ui/ContextMenu";
import type { SubtitleTrack } from "../../lib/providers";
import {
  chooseTrackId,
  parseTranscriptVtt,
  readTrackPreferences,
  writeTrackPreference,
  type TranscriptCue,
} from "../../lib/media-tracks";
import { sourceQualityLabel } from "../../lib/source-quality";
import {
  playbackServerIdentity,
  playbackServersForSources,
  preferredSourceIndexForServer,
} from "../../lib/source-servers";
import {
  applyPlaybackRate,
  DEFAULT_PLAYBACK_RATE,
  formatPlaybackRate,
  PLAYBACK_RATES,
  type PlaybackRate,
} from "../../lib/playback-speed";
import { usePlayerMediaLifecycle } from "../../lib/use-player-media-lifecycle";
import { EmbeddedPlayer } from "./EmbeddedPlayer";
import { resolvePlaybackTarget } from "../../lib/embedded-player";
import { YouTubeVideo, youTubeControlsStay } from "./YouTubeVideo";

import {
  IS_DESKTOP,
  readAmbientPreference,
  readDesktopHaloPreference,
  shouldGlow,
  writeAmbientPreference,
  writeDesktopHaloPreference,
} from "../../lib/ambient";
import { readAutoNextPreference } from "../../lib/auto-next";
import { readYouTubeControlsPreference } from "../../lib/youtube-controls";
import { armEpisodeAutoplay } from "../../lib/episode-autoplay";
import {
  autoSkipRangeKey,
  findAutoSkipRange,
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
} from "../../lib/auto-skip";
import { disposeHalo, hideHalo, prepareHalo, showHalo, syncHalo } from "../../lib/halo";
import { setPlayerFullscreenScrollLock } from "../../lib/player-fullscreen-scroll-lock";
import type { ProgressIdentityFields } from "../../lib/media-identity";
import { setScreenPlayer } from "../../lib/screen-player";
import { isEpisodeCompleted, shouldResumeEpisode } from "../../lib/episode-progress.js";
import {
  endSleepSession,
  finishSleepEpisode,
  keepSleepVolume,
  onSleepStop,
  reportSleepPlayback,
  setSleepSettings,
  useSleep,
} from "../../lib/sleep-mode";

declare global {
  interface Window {
    Anime3rbAndroid?: {
      setPlayerUiState: (fullscreen: boolean) => void;
      setPlayerPlaybackActive: (active: boolean) => void;
      /** Brightness of the app's own window, 0 to 1; the phone's setting stays as it is. */
      setPlayerScreenBrightness?: (value: number) => void;
      clearPlayerScreenBrightness?: () => void;
      startEpisodeDownload?: (link: string, id: string, title: string) => boolean;
      episodeDownloadStatus?: (id: string) => string;
      cancelEpisodeDownload?: (id: string) => void;
      /** Asks yt-dlp; the answer comes to window.__kuroganeYtdlp (lib/ytdlp.ts). */
      ytdlp?: (id: number, kind: string, value: string) => boolean;
      /** Tells Android to read the song again (lib/android-music.ts). */
      musicChanged?: () => void;
      /** Leaves the screen with the music playing on; false when none is loaded. */
      leaveWithMusic?: () => boolean;
      /** Whether Android lets the app draw over other apps. */
      canShowIsland?: () => boolean;
      /** Opens Android's own switch for that. */
      askForIsland?: () => void;
      /** Reads the phone's clipboard; the answer comes to window.__kuroganeClipboard (lib/keyboard-clipboard.ts). */
      readClipboard?: () => void;
      /** Opens the phone's own keyboard for the field in focus. */
      showPhoneKeyboard?: () => void;
      /** Whether the phone has a speech service. */
      canListen?: () => boolean;
      /** Listens in a language such as "ar-SA"; the words come to window.__kuroganeVoice (lib/voice-typing.ts). */
      startListening?: (language: string) => void;
      stopListening?: () => void;
      /** Asks Play services for a Google token; the answer comes to window.__kuroganeGoogle (lib/google-link.ts). */
      askGoogle?: (id: number, email: string, ask: boolean) => void;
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
  isMediaOnly?: boolean;
  progressName?: string;
  progressIdentity?: ProgressIdentityFields;
};

type CinemaFullscreenSnapshot = {
  mode: "native" | "document" | "android";
  wasFullscreen: boolean;
};

type PlayerSubtitleChoice = {
  id: string;
  label: string;
  language: string;
  isDefault: boolean;
  kind: "external" | "native" | "hls";
  external?: SubtitleTrack;
  native?: TextTrack;
  hlsIndex?: number;
};

type NativeAudioTrack = {
  id: string;
  label: string;
  language: string;
  enabled: boolean;
};

type NativeAudioTrackList = ArrayLike<NativeAudioTrack> & EventTarget;

type PlayerAudioChoice = {
  id: string;
  label: string;
  language: string;
  isDefault: boolean;
  index: number;
  source: "hls" | "native";
};

const DOUBLE_TAP_MS = 300;
/** Canvas-pixel blur for the phone glow: about the desktop 72px CSS blur once scaled up. */
const GLOW_LITE_BLUR_PX = 4;
/** How often Cinematic light copies the current frame (10 times a second). */
const GLOW_PAINT_MS = 100;

/** Twelve spokes, like the Apple activity indicator. */
const SPINNER_SPOKES = Array.from({ length: 12 }, (_, index) => index);

export default function Player({
  url,
  animeName,
  animeImage,
  episode,
  next,
  onNext,
  onProgressSaved,
  isMediaOnly = false,
  progressName,
  progressIdentity,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const settingsRoot = useRef<HTMLDivElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsPanel = useRef<HTMLDivElement>(null);
  const activeTranscriptCue = useRef<HTMLButtonElement | null>(null);
  const idle = useRef<number | null>(null);
  const cursorIdle = useRef<number | null>(null);
  const latestMenu = useRef(false);
  const latestPlaying = useRef(false);
  const lastTouch = useRef<{ at: number; side: "left" | "right" } | null>(null);
  // Until this time, clicks are swallowed: the tap that revealed hidden
  // controls must not also activate the control that appears under the finger.
  const revealTapUntil = useRef(0);
  const tapCandidate = useRef<{ pointerId: number; startX: number; startY: number; side: "left" | "right"; moved: boolean; revealOnly: boolean } | null>(null);
  const touchGesture = useRef<{ pointerId: number; startY: number; startVolume: number; active: boolean } | null>(null);
  const seekFeedbackTimer = useRef<number | null>(null);
  const volumeFeedbackTimer = useRef<number | null>(null);
  const seekDrag = useRef(false);
  const tapTimer = useRef<number | null>(null);
  const pointerType = useRef("");
  const latestLocked = useRef(false);
  const skipRequestFor = useRef("");
  const skipAttempts = useRef({ url: "", count: 0 });
  const [skipRetry, setSkipRetry] = useState(0);
  const cueLoadingFor = useRef<string | null>(null);
  const cueRetryAt = useRef(0);
  const cinemaFullscreenSnapshot = useRef<CinemaFullscreenSnapshot | null>(null);
  const pipActiveRef = useRef(false);
  const pipRestorePendingRef = useRef(false);

  const [menu, setMenu] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<PlaybackRate>(DEFAULT_PLAYBACK_RATE);
  const [playbackSpeedError, setPlaybackSpeedError] = useState("");
  const [settingsPage, setSettingsPage] = useState<"main" | "quality" | "speed" | "server" | "tracks" | "transcript" | "sleep">("main");
  const [trackListVersion, setTrackListVersion] = useState(0);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null);
  const [selectedAudioId, setSelectedAudioId] = useState<string | null>(null);
  const [subtitleObjectUrl, setSubtitleObjectUrl] = useState<string | null>(null);
  const [subtitleError, setSubtitleError] = useState("");
  const [loadedTranscriptCues, setLoadedTranscriptCues] = useState<TranscriptCue[]>([]);
  const [hidden, setHidden] = useState(false);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [theater, setTheater] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [contextMenuAt, setContextMenuAt] = useState<ContextMenuPoint | null>(null);
  const closeContextMenu = useCallback(() => setContextMenuAt(null), []);
  const [fullscreenError, setFullscreenError] = useState("");
  const [seekFeedback, setSeekFeedback] = useState<"left" | "right" | null>(null);
  // The level stays after the swipe so the bar can fade out with it.
  const [volumeFeedback, setVolumeFeedback] = useState({ shown: false, level: 0 });
  const [cues, setCues] = useState<Cue[]>([]);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [ranges, setRanges] = useState<{ start: number; end: number }[]>([]);
  const [autoRanges, setAutoRanges] = useState<AutoSkipRange[]>([]);
  const handledAutoSkipRangesRef = useRef(new Set<string>());
  const [ambientOn, setAmbient] = useState(readAmbientPreference);
  const [haloOn, setDesktopHalo] = useState(readDesktopHaloPreference);
  const sleep = useSleep();
  // Sleep mode darkens the room, so the glow rests with it. The settings stay.
  const ambient = ambientOn && !sleep.active;
  const desktopHalo = haloOn && !sleep.active;
  const [sleepStopped, setSleepStopped] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const autoNextRef = useRef<boolean | null>(null);
  if (autoNextRef.current === null) {
    autoNextRef.current = readAutoNextPreference();
  }
  const nextEpisodeRef = useRef(next);
  nextEpisodeRef.current = next;
  const onNextRef = useRef(onNext);
  onNextRef.current = onNext;
  const handledEndedEpisodeRef = useRef<string | null>(null);
  const glow = useRef<HTMLCanvasElement | null>(null);

  const [youtubeControls] = useState(readYouTubeControlsPreference);
  /** The episode that went back to YouTube's own controls. */
  const [youtubeTrouble, setYouTubeTrouble] = useState("");

  const media = usePlayerMediaLifecycle({
    video,
    url,
    animeName,
    animeImage,
    episodeNumber: episode.number,
    progressName,
    progressIdentity,
    providerId: progressIdentity?.providerId ?? "anime3rb",
    youtubeInApp: youtubeControls && youtubeTrouble !== url && !youTubeControlsStay(),
    onProgressSaved,
  });
  const {
    data,
    current,
    inAppYouTube = false,
    error,
    reloadEpisode = () => {},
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
    volume,
    muted,
    toggle,
    setWanted,
    seekBy,
    syncVolume,
    reportExternalPlaybackState,
    selectSource,
    isCurrentEpisode,
    isLoadedEpisode,
    updateArtworkForEpisode,
    hlsAudioTracks,
    selectHlsAudioTrack,
    hlsSubtitleTracks,
    selectHlsSubtitleTrack,
    hlsLevels = [],
    hlsLevel = -1,
    selectHlsLevel = () => {},
  } = media;
  useEffect(() => {
    seekDrag.current = false;
    setSeekPreview(null);
  }, [url, source]);
  const isEmbeddedSource = current?.target?.type === "embed" && !inAppYouTube;
  // The halo is a plain video element in another window: it can follow only a
  // file it can fetch itself, at the address the player uses. Another site's
  // page or a file that needs the app's Referer proxy would leave it empty.
  const haloSrc = current && !inAppYouTube && !isEmbeddedSource && current.proxied !== true &&
    resolvePlaybackTarget(current)?.type === "direct"
    ? current.src
    : "";
  const pipPlatformSupported = IS_DESKTOP && !window.Anime3rbAndroid;
  const playerTrackProviderId = progressIdentity?.providerId ?? "anime3rb";
  const serverOptions = useMemo(
    () => playbackServersForSources(data?.sources ?? [], playerTrackProviderId),
    [data?.sources, playerTrackProviderId],
  );
  const currentServer = current ? playbackServerIdentity(current, playerTrackProviderId) : null;
  const nativeQualityOptions = useMemo(
    () => hlsLevels.slice().sort((left, right) => (right.height ?? 0) - (left.height ?? 0)),
    [hlsLevels],
  );
  const showNativeQualities = !isEmbeddedSource && nativeQualityOptions.length > 1;
  // Shown beside "Quality" in the settings menu, like the playback speed value.
  const currentQualityLabel = showNativeQualities
    ? hlsLevel < 0
      ? "Auto"
      : nativeQualityOptions.find((level) => level.index === hlsLevel)?.label ?? "Auto"
    : current
      ? current.premium && !/premium/i.test(sourceQualityLabel(current))
        ? `${sourceQualityLabel(current)} Premium`
        : sourceQualityLabel(current)
      : "";

  const nativeTextTracks = useMemo(() => {
    const tracks = video.current?.textTracks;
    if (!tracks) return [];
    return Array.from(tracks).filter((track) => track.id !== "anime3rb-external-subtitle-track"
      && (track.kind === "subtitles" || track.kind === "captions"));
  }, [trackListVersion, url, source, sourceRetryKey, inAppYouTube, hlsSubtitleTracks]);

  const nativeAudioTrackList = (video.current as (HTMLVideoElement & {
    audioTracks?: NativeAudioTrackList;
  }) | null)?.audioTracks;
  const nativeAudioTracks = useMemo(
    () => Array.from(nativeAudioTrackList ?? []),
    [trackListVersion, url, source, sourceRetryKey],
  );

  const subtitleChoices = useMemo<PlayerSubtitleChoice[]>(() => [
    ...(current?.subtitles ?? []).map((track) => ({
      id: "external:" + (track.id || track.url),
      label: track.label,
      language: track.language,
      isDefault: track.isDefault === true,
      kind: "external" as const,
      external: track,
    })),
    ...hlsSubtitleTracks.map((track) => ({
      id: "hls:" + track.id,
      label: track.label,
      language: track.language,
      isDefault: track.isDefault,
      kind: "hls" as const,
      hlsIndex: track.index,
    })),
    ...(hlsSubtitleTracks.length ? [] : nativeTextTracks.map((track, index) => ({
      id: "native:" + (track.id || `${track.language}:${track.label}:${index}`),
      label: track.label || track.language || `Subtitle ${index + 1}`,
      language: track.language,
      isDefault: track.mode === "showing",
      kind: "native" as const,
      native: track,
    }))),
  ], [current?.subtitles, hlsSubtitleTracks, nativeTextTracks]);

  const audioChoices = useMemo<PlayerAudioChoice[]>(() => {
    if (hlsAudioTracks.length) {
      return hlsAudioTracks.map((track) => ({
        id: "audio:hls:" + track.id,
        label: track.label,
        language: track.language,
        isDefault: track.isDefault,
        index: track.index,
        source: "hls" as const,
      }));
    }
    return nativeAudioTracks.map((track, index) => ({
      id: "audio:native:" + (track.id || String(index)),
      label: track.label || track.language || `Audio ${index + 1}`,
      language: track.language || "",
      isDefault: track.enabled,
      index,
      source: "native" as const,
    }));
  }, [nativeAudioTracks, hlsAudioTracks]);

  const selectedSubtitleChoice = subtitleChoices.find((track) => track.id === selectedSubtitleId) ?? null;
  const selectedSubtitleKind = selectedSubtitleChoice?.kind;
  const externalSubtitle = selectedSubtitleChoice?.kind === "external"
    ? selectedSubtitleChoice.external ?? null
    : null;
  const selectedAudioChoice = audioChoices.find((track) => track.id === selectedAudioId) ?? null;
  const trackControlsAvailable = !isEmbeddedSource && (subtitleChoices.length > 0 || audioChoices.length > 0);
  const providerTranscript = current?.transcript?.cues?.length
    ? current.transcript
    : data?.transcript?.cues?.length ? data.transcript : null;
  const transcriptCues = providerTranscript?.cues ?? loadedTranscriptCues;

  useEffect(() => {
    const node = video.current;
    if (!node) return;
    const refresh = () => setTrackListVersion((version) => version + 1);
    const textTracks = node.textTracks;
    const audioTracks = (node as HTMLVideoElement & { audioTracks?: NativeAudioTrackList }).audioTracks;
    textTracks?.addEventListener?.("addtrack", refresh);
    textTracks?.addEventListener?.("change", refresh);
    audioTracks?.addEventListener?.("addtrack", refresh);
    audioTracks?.addEventListener?.("change", refresh);
    node.addEventListener("loadedmetadata", refresh);
    return () => {
      textTracks?.removeEventListener?.("addtrack", refresh);
      textTracks?.removeEventListener?.("change", refresh);
      audioTracks?.removeEventListener?.("addtrack", refresh);
      audioTracks?.removeEventListener?.("change", refresh);
      node.removeEventListener("loadedmetadata", refresh);
    };
  }, [url, source, sourceRetryKey, isEmbeddedSource, inAppYouTube]);

  useEffect(() => {
    const preferences = readTrackPreferences(playerTrackProviderId);
    const languages = typeof navigator === "undefined" ? [] : navigator.languages;
    const selectedSubtitle = chooseTrackId(subtitleChoices, preferences.subtitle, languages);
    const selectedAudio = chooseTrackId(audioChoices, preferences.audio, languages);
    setSelectedSubtitleId(selectedSubtitle);
    setSelectedAudioId(selectedAudio);
    if (preferences.subtitle !== "off" && selectedSubtitle && selectedSubtitle !== preferences.subtitle) {
      writeTrackPreference(playerTrackProviderId, "subtitle", selectedSubtitle);
    }
    if (selectedAudio && selectedAudio !== preferences.audio) {
      writeTrackPreference(playerTrackProviderId, "audio", selectedAudio);
    }
  }, [playerTrackProviderId, subtitleChoices, audioChoices]);

  useEffect(() => {
    const node = video.current;
    if (!node) return;

    if (selectedSubtitleChoice?.kind === "hls") {
      selectHlsSubtitleTrack(selectedSubtitleChoice.hlsIndex ?? -1);
    } else {
      selectHlsSubtitleTrack(-1);
      nativeTextTracks.forEach((track) => {
        track.mode = selectedSubtitleChoice?.kind === "native" && selectedSubtitleChoice.native === track
          ? "showing"
          : "disabled";
      });
    }

    const nativeTrack = selectedSubtitleChoice?.kind === "native"
      ? selectedSubtitleChoice.native
      : selectedSubtitleChoice?.kind === "hls"
        ? nativeTextTracks.find((track) =>
            track.language === selectedSubtitleChoice.language &&
            (!selectedSubtitleChoice.label || track.label === selectedSubtitleChoice.label))
        : null;
    if (!nativeTrack) {
      if (selectedSubtitleChoice?.kind !== "external") {
        setLoadedTranscriptCues((current) => current.length ? [] : current);
      }
      return;
    }

    const updateTranscript = () => {
      const parsed = nativeTrack.cues ? Array.from(nativeTrack.cues)
        .map((cue) => ({
          start: cue.startTime,
          end: cue.endTime,
          text: ("text" in cue ? String(cue.text ?? "") : "").replace(/<[^>]*>/g, "").trim(),
        }))
        .filter((cue) => Number.isFinite(cue.start) && cue.end > cue.start && cue.text)
        .sort((left, right) => left.start - right.start) : [];
      setLoadedTranscriptCues(parsed);
    };
    nativeTrack.addEventListener("cuechange", updateTranscript);
    updateTranscript();
    return () => nativeTrack.removeEventListener("cuechange", updateTranscript);
  }, [nativeTextTracks, selectedSubtitleChoice, selectHlsSubtitleTrack, trackListVersion]);

  useEffect(() => {
    if (!selectedAudioChoice) return;
    if (selectedAudioChoice.source === "hls") {
      selectHlsAudioTrack(selectedAudioChoice.index);
      return;
    }
    nativeAudioTracks.forEach((track, index) => {
      track.enabled = selectedAudioChoice.source === "native" && selectedAudioChoice.index === index;
    });
  }, [nativeAudioTracks, selectedAudioChoice, selectHlsAudioTrack]);

  useEffect(() => {
    const track = externalSubtitle;
    let cancelled = false;
    let objectUrl: string | null = null;
    setSubtitleObjectUrl(null);
    setSubtitleError("");

    if (!track) {
      if (selectedSubtitleKind !== "native") setLoadedTranscriptCues([]);
      return () => { cancelled = true; };
    }

    loadSubtitleTrack(track, playerTrackProviderId)
      .then((payload) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([payload], { type: "text/vtt;charset=utf-8" }));
        setSubtitleObjectUrl(objectUrl);
        setLoadedTranscriptCues(parseTranscriptVtt(payload));
      })
      .catch(() => {
        if (!cancelled) {
          setSubtitleError("Could not load this subtitle track. Select another track or turn subtitles off.");
          setLoadedTranscriptCues([]);
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [externalSubtitle, selectedSubtitleKind, playerTrackProviderId]);

  useEffect(() => {
    if (!menu || settingsPage !== "transcript") return;
    activeTranscriptCue.current?.scrollIntoView?.({ block: "nearest" });
  }, [menu, settingsPage, time]);

  const chooseSubtitle = (id: string | null) => {
    setSelectedSubtitleId(id);
    writeTrackPreference(playerTrackProviderId, "subtitle", id ?? "off");
    setSubtitleError("");
  };

  const chooseAudio = (id: string) => {
    setSelectedAudioId(id);
    writeTrackPreference(playerTrackProviderId, "audio", id);
  };


  const sleepKey = progressIdentity?.canonicalPlaybackItemId
    ?? (progressIdentity?.playbackItemId ? `${progressIdentity.providerId}:${progressIdentity.mediaId}:${progressIdentity.playbackItemId}` : url);

  /** Goes on by itself after an episode ended, unless Sleep mode asks first. */
  const advanceAfterEnd = useCallback((key: string) => {
    const nextEpisode = nextEpisodeRef.current;
    const play = nextEpisode && (() => {
      armEpisodeAutoplay(nextEpisode.url);
      onNextRef.current(nextEpisode);
    });
    const auto = Boolean(autoNextRef.current);
    const wait = finishSleepEpisode(key, true, play ? { play, auto } : null);
    if (!wait && auto) play?.();
  }, []);

  const embedStart = () => {
    const saved = progressEntryFor(url, progressIdentity);
    return saved && shouldResumeEpisode(saved.time, saved.duration, saved.manualWatched) ? saved.time : 0;
  };

  // A new episode, or the embed playing again, can end again.
  useEffect(() => { handledEndedEpisodeRef.current = null; }, [url]);

  const advanceEmbeddedEpisode = () => {
    if (handledEndedEpisodeRef.current === url) return;
    handledEndedEpisodeRef.current = url;
    advanceAfterEnd(sleepKey);
  };

  // An episode left after its completion point is a finished one too.
  const lastPosition = useRef({ url, time: 0, duration: 0 });
  useEffect(() => {
    // The old position stays in place for the first render of a new episode.
    lastPosition.current = lastPosition.current.url === url ? { url, time, duration } : { url, time: 0, duration: 0 };
  }, [url, time, duration]);
  useEffect(() => () => {
    const last = lastPosition.current;
    if (last.url === url && isEpisodeCompleted(last.time, last.duration)) finishSleepEpisode(sleepKey, false);
  }, [url, sleepKey]);

  useEffect(() => { reportSleepPlayback(playing, buffering); }, [playing, buffering]);
  useEffect(() => () => reportSleepPlayback(false), []);

  useEffect(() => { setSleepStopped(false); }, [url, source, sourceRetryKey]);

  // Advance only for a genuine ended event from this episode's active media element.
  useEffect(() => {
    const node = video.current;
    if (!node) return;

    const onPlay = (event: Event) => {
      if (event.currentTarget !== node || video.current !== node || !isCurrentEpisode(url)) return;
      handledEndedEpisodeRef.current = null;
    };
    const onEnded = (event: Event) => {
      if (
        event.currentTarget !== node ||
        video.current !== node ||
        !node.ended ||
        !isCurrentEpisode(url) ||
        !isLoadedEpisode(url)
      ) return;

      if (handledEndedEpisodeRef.current === url) return;
      handledEndedEpisodeRef.current = url;

      advanceAfterEnd(sleepKey);
    };

    node.addEventListener("play", onPlay);
    node.addEventListener("ended", onEnded);
    return () => {
      node.removeEventListener("play", onPlay);
      node.removeEventListener("ended", onEnded);
    };
  }, [url, source, sourceRetryKey, inAppYouTube, sleepKey, advanceAfterEnd, isCurrentEpisode, isLoadedEpisode]);

  // Playback speed is scoped to this Player session and resets only for a new episode.
  useEffect(() => {
    setPlaybackRate(DEFAULT_PLAYBACK_RATE);
    setPlaybackSpeedError("");
  }, [url]);

  useEffect(() => {
    const node = video.current;
    if (!node) return;

    if (!applyPlaybackRate(node, playbackRate)) {
      setPlaybackSpeedError("This video source does not support that speed. The player has reset to 1×.");
      if (playbackRate !== DEFAULT_PLAYBACK_RATE) {
        setPlaybackRate(DEFAULT_PLAYBACK_RATE);
      }
      return;
    }

    setPlaybackSpeedError("");
  }, [playbackRate, source, sourceRetryKey, inAppYouTube]);

  const ended = Boolean(video.current?.ended);
  latestLocked.current = locked;
  latestMenu.current = menu;
  latestPlaying.current = playing;
  // A maximized window leaves the halo off-screen, so it would decode a
  // second video for nothing.
  const glowOn = IS_DESKTOP && !windowMaximized && shouldGlow(desktopHalo, Boolean(haloSrc), fullscreen, theater);

  const restoreCinemaFullscreen = useCallback(async () => {
    const snapshot = cinemaFullscreenSnapshot.current;
    cinemaFullscreenSnapshot.current = null;
    if (!snapshot) return;

    try {
      if (!snapshot.wasFullscreen) {
        if (snapshot.mode === "native") {
          const appWindow = getCurrentWindow();
          await appWindow.setFullscreen(false);
          if (await appWindow.isFullscreen()) {
            throw new Error("The app window stayed in fullscreen after theater mode.");
          }
        } else if (snapshot.mode === "document" && document.fullscreenElement) {
          await document.exitFullscreen();
        }
        // Android's immersive-mode bridge follows this state through the
        // existing fullscreen effect below.
        setFullscreen(false);
      } else {
        setFullscreen(true);
      }
    } catch (error) {
      console.error("Unable to restore the app window after theater mode.", error);
      setFullscreenError("The app could not leave fullscreen after theater mode.");
    }
  }, []);

  // On a phone the player already fills the screen in full screen, so cinema
  // mode (a smaller frame in the middle) only got in the way.
  const cinemaAvailable = !window.Anime3rbAndroid &&
    !(typeof window.matchMedia === "function" && window.matchMedia("(hover: none) and (pointer: coarse)").matches);

  const toggleTheaterMode = useCallback(async () => {
    if (theater) {
      setTheater(false);
      return;
    }

    setFullscreenError("");

    if (window.Anime3rbAndroid) {
      cinemaFullscreenSnapshot.current = { mode: "android", wasFullscreen: fullscreen };
      if (!fullscreen) setFullscreen(true);
      setTheater(true);
      return;
    }

    if (IS_DESKTOP) {
      let appWindow: ReturnType<typeof getCurrentWindow> | null = null;
      let previousNativeFullscreen: boolean | null = null;
      try {
        appWindow = getCurrentWindow();
        previousNativeFullscreen = await appWindow.isFullscreen();
        if (!previousNativeFullscreen) {
          await appWindow.setFullscreen(true);
          let confirmed = false;
          for (let attempt = 0; attempt < 6; attempt += 1) {
            if (await appWindow.isFullscreen()) {
              confirmed = true;
              break;
            }
            await new Promise((resolve) => window.setTimeout(resolve, 40));
          }
          if (!confirmed) {
            throw new Error("Tauri did not confirm app-window fullscreen.");
          }
        }
        cinemaFullscreenSnapshot.current = {
          mode: "native",
          wasFullscreen: previousNativeFullscreen,
        };
        setFullscreen(true);
        setTheater(true);
        return;
      } catch (error) {
        if (appWindow && previousNativeFullscreen === false) {
          await appWindow.setFullscreen(false).catch(() => {});
        }
        // A browser preview has no Tauri window; continue with the document
        // Fullscreen API so its whole app can still fill the display.
        console.debug("Native app fullscreen is unavailable for theater mode.", error);
      }
    }

    const wasFullscreen = document.fullscreenElement !== null;
    try {
      if (!wasFullscreen) {
        const root = document.documentElement;
        if (typeof root.requestFullscreen !== "function") {
          throw new Error("The document Fullscreen API is unavailable.");
        }
        await root.requestFullscreen({ navigationUI: "hide" });
        if (document.fullscreenElement !== root) {
          throw new Error("The document did not enter fullscreen.");
        }
      }
      cinemaFullscreenSnapshot.current = { mode: "document", wasFullscreen };
      setFullscreen(true);
      setTheater(true);
    } catch (error) {
      console.error("Unable to enter fullscreen for theater mode.", error);
      setFullscreenError("Theater mode could not make the app fill the screen.");
    }
  }, [fullscreen, theater]);

  useEffect(() => {
    if (!theater) return;
    return () => { void restoreCinemaFullscreen(); };
  }, [restoreCinemaFullscreen, theater]);

  // Theater mode belongs to the whole watch page, not only the player box.
  // Mark the document so its surrounding navigation and episode list can be
  // hidden while the player keeps its own controls available for exit.
  useEffect(() => {
    const root = document.documentElement;
    if (theater) root.setAttribute("data-anime3rb-cinema", "true");
    else root.removeAttribute("data-anime3rb-cinema");

    return () => root.removeAttribute("data-anime3rb-cinema");
  }, [theater]);

  // Paint the current frame into a low-resolution canvas; CSS stretches and
  // blurs it into a background layer behind the complete app.
  useEffect(() => {
    const canvas = glow.current;
    const node = video.current;
    // YouTube's picture belongs to its own frame and cannot be copied.
    if (!ambient || !canvas || !node || inAppYouTube) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    // Phones blur the tiny 32x18 frame here, in the canvas, and the browser
    // only scales it up. A CSS blur over the whole screen was redone on every
    // repaint at the phone's pixel density and made the watch page lag.
    const lite = !IS_DESKTOP;
    if (lite) context.filter = `blur(${GLOW_LITE_BLUR_PX}px) saturate(1.8)`;

    // A timer at the paint rate, not a per-frame loop: requestAnimationFrame
    // woke the page 60 times a second, even while paused, to skip 5 of 6 frames.
    let paintedTime = -1;
    let paintedSource = "";
    const paint = () => {
      if (document.hidden || node.readyState < 2) return;
      // A paused frame does not change: repainting it re-blurred the whole
      // screen ten times a second for nothing.
      if (node.paused && node.currentTime === paintedTime && node.currentSrc === paintedSource) return;
      paintedTime = node.currentTime;
      paintedSource = node.currentSrc;
      try {
        // A blurred draw leaves soft transparent edges; clear the last frame
        // so it does not build up there.
        if (lite) context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(node, 0, 0, canvas.width, canvas.height);
      } catch {
        // The next frame will try again.
      }
    };
    paint();
    const timer = window.setInterval(paint, GLOW_PAINT_MS);
    return () => window.clearInterval(timer);
  }, [ambient, url, source, sourceRetryKey, inAppYouTube]);

  // Show or hide the desktop halo. It is created from the frontend because
  // building a window inside a Rust command deadlocks the UI thread.
  useEffect(() => {
    if (glowOn) void showHalo();
    else disposeHalo();
  }, [glowOn]);

  // Preload only while the separate desktop halo is enabled.
  useEffect(() => {
    if (desktopHalo && haloSrc) void prepareHalo();
  }, [desktopHalo, haloSrc]);

  // Track maximize only while the halo is enabled.
  useEffect(() => {
    if (!IS_DESKTOP || !desktopHalo) return;
    let disposed = false;
    let stop: (() => void) | null = null;
    try {
      const appWindow = getCurrentWindow();
      const check = () => {
        void appWindow.isMaximized().then((maximized) => {
          if (!disposed) setWindowMaximized(maximized);
        }).catch(() => {});
      };
      check();
      void appWindow.onResized(check).then((off) => {
        if (disposed) off();
        else stop = off;
      }).catch(() => {});
    } catch {
      // Outside Tauri there is no window to track.
    }
    return () => {
      disposed = true;
      stop?.();
    };
  }, [desktopHalo]);

  // Feed the halo the same source and position, and answer its ready signal.
  useEffect(() => {
    if (!glowOn || !haloSrc) return;

    const send = () => {
      const node = video.current;
      // A hidden halo still decoded its video; unload it while minimized.
      if (!node || document.hidden) {
        syncHalo({ src: "", time: 0, playing: false });
        return;
      }
      syncHalo({ src: haloSrc, time: node.currentTime, playing: !node.paused });
    };

    send();
    const off = listen("ambient-ready", send);
    const timer = window.setInterval(send, 2000);
    return () => {
      window.clearInterval(timer);
      void off.then((stop) => stop());
    };
  }, [glowOn, haloSrc, playing]);

  // Do not leave a glowing ring on the desktop while the app is minimized.
  useEffect(() => {
    if (!glowOn) return;
    const onVisibility = () => {
      if (document.hidden) {
        syncHalo({ src: "", time: 0, playing: false });
        void hideHalo();
      } else {
        void showHalo();
        const node = video.current;
        if (node && haloSrc) syncHalo({ src: haloSrc, time: node.currentTime, playing: !node.paused });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [glowOn, haloSrc]);

  useEffect(() => () => disposeHalo(), []);

  useEffect(() => {
    setCues([]);
    setRanges([]);
    setAutoRanges([]);
    handledAutoSkipRangesRef.current.clear();
    skipRequestFor.current = "";
    cueLoadingFor.current = null;
    cueRetryAt.current = 0;
  }, [url]);

  const ensureCues = useCallback(async () => {
    const episodeUrl = url;
    const episodeData = data;
    if (
      !episodeData ||
      !isLoadedEpisode(episodeUrl) ||
      !isCurrentEpisode(episodeUrl) ||
      cueLoadingFor.current === episodeUrl ||
      cues.length > 0 ||
      Date.now() < cueRetryAt.current
    ) return;

    cueLoadingFor.current = episodeUrl;
    try {
      let thumbnailUrl = episodeData.thumbs;
      if (!thumbnailUrl && episodeData.thumbnail_page) {
        const metadata = await thumbnailInfo(episodeData.thumbnail_page);
        if (!isCurrentEpisode(episodeUrl) || !isLoadedEpisode(episodeUrl)) return;
        if (metadata.poster || metadata.thumbs) {
          updateArtworkForEpisode(episodeUrl, metadata);
        }
        thumbnailUrl = metadata.thumbs;
      }

      if (thumbnailUrl) {
        const list = await loadCues(thumbnailUrl);
        if (!isCurrentEpisode(episodeUrl) || !isLoadedEpisode(episodeUrl)) return;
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
  }, [data, cues.length, url, isLoadedEpisode, isCurrentEpisode, updateArtworkForEpisode]);

  useEffect(() => {
    if (data && isLoadedEpisode(url)) void ensureCues();
  }, [data?.thumbs, data?.thumbnail_page, ensureCues, url, isLoadedEpisode]);

  useEffect(() => {
    // AniSkip needs the real media duration; zero is only the pre-metadata state.
    if (
      isMediaOnly ||
      !isLoadedEpisode(url) ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      skipRequestFor.current === url
    ) return;

    // Run once per episode even if metadata or artwork updates trigger more renders.
    skipRequestFor.current = url;
    if (skipAttempts.current.url !== url) skipAttempts.current = { url, count: 0 };
    skipAttempts.current.count += 1;
    const attempt = skipAttempts.current.count;
    // The episode's own provider: the globally selected one may differ (an
    // Anime3rb episode opened from Continue Watching while TopCinema is
    // selected), and then no skip times were found at all.
    fetchSkips(animeName, episode.number, duration, playerTrackProviderId)
      .then((result) => {
        if (!isCurrentEpisode(url)) return;
        setRanges(result.ranges);
        setAutoRanges(Array.isArray(result.autoRanges) ? result.autoRanges : []);
      })
      .catch(() => {
        // One failed lookup used to hide Skip for the whole episode. Retry a
        // couple of times, backing off.
        if (attempt >= 3) return;
        window.setTimeout(() => {
          if (skipRequestFor.current !== url || !isCurrentEpisode(url)) return;
          skipRequestFor.current = "";
          setSkipRetry((value) => value + 1);
        }, 4000 * attempt);
      });
  }, [url, animeName, episode.number, duration, isLoadedEpisode, isCurrentEpisode, isMediaOnly, playerTrackProviderId, skipRetry]);

  // Auto Skip consumes only the explicitly typed OP/ED ranges supplied by AniSkip.
  // Read preferences per event so a Settings change takes effect without reloading playback.
  useEffect(() => {
    const node = video.current;
    if (!node) return;

    const onTimeUpdate = () => {
      if (
        video.current !== node ||
        !isCurrentEpisode(url) ||
        !isLoadedEpisode(url) ||
        node.paused ||
        node.ended ||
        node.seeking
      ) return;

      const range = findAutoSkipRange(
        node.currentTime,
        node.duration,
        autoRanges,
        {
          opening: readAutoSkipOpeningPreference(),
          ending: readAutoSkipEndingPreference(),
        },
        handledAutoSkipRangesRef.current,
      );
      if (!range) return;

      try {
        node.currentTime = range.end;
      } catch {
        // A media element that cannot seek must not mark this range as handled.
        return;
      }
      handledAutoSkipRangesRef.current.add(autoSkipRangeKey(range));
      setTime(range.end);
    };

    node.addEventListener("timeupdate", onTimeUpdate);
    return () => node.removeEventListener("timeupdate", onTimeUpdate);
  }, [url, source, sourceRetryKey, inAppYouTube, autoRanges, isLoadedEpisode, isCurrentEpisode, setTime]);

  useEffect(() => {
    const node = video.current;
    if (!node || isEmbeddedSource || !pipPlatformSupported) {
      pipRestorePendingRef.current = false;
      pipActiveRef.current = false;
      setPipSupported(false);
      setPipActive(false);
      return;
    }

    const supported = Boolean(
      document.pictureInPictureEnabled &&
      typeof node.requestPictureInPicture === "function"
    );
    setPipSupported(supported && (
      Boolean(current) ||
      pipActiveRef.current ||
      pipRestorePendingRef.current ||
      document.pictureInPictureElement === node
    ));
    if (!supported) {
      pipRestorePendingRef.current = false;
      pipActiveRef.current = false;
      setPipActive(false);
      return;
    }

    // Some engines keep PiP attached to the same video element during a
    // source reload; others leave PiP and need a best-effort restore once the
    // replacement source or episode has metadata. Preserve the user's intent.
    const wasActive = (
      pipActiveRef.current ||
      document.pictureInPictureElement === node ||
      pipRestorePendingRef.current
    );
    const isActive = document.pictureInPictureElement === node;
    if (wasActive && !isActive) pipRestorePendingRef.current = true;
    pipActiveRef.current = isActive;
    setPipActive(isActive);

    const onEnter = () => {
      pipRestorePendingRef.current = false;
      pipActiveRef.current = true;
      setPipActive(true);
    };
    const onLeave = () => {
      pipActiveRef.current = false;
      setPipActive(false);
    };
    const restorePictureInPicture = () => {
      if (!pipRestorePendingRef.current || video.current !== node) return;
      if (document.pictureInPictureElement === node) {
        pipRestorePendingRef.current = false;
        pipActiveRef.current = true;
        setPipActive(true);
        return;
      }

      void node.requestPictureInPicture().then(() => {
        if (video.current !== node) return;
        pipRestorePendingRef.current = false;
        pipActiveRef.current = true;
        setPipActive(true);
      }).catch(() => {
        // Re-requesting can be rejected when the platform requires a fresh
        // user gesture. Keep playback running and let the user enter PiP again.
        pipRestorePendingRef.current = false;
        pipActiveRef.current = false;
        setPipActive(false);
      });
    };

    node.addEventListener("enterpictureinpicture", onEnter);
    node.addEventListener("leavepictureinpicture", onLeave);
    if (pipRestorePendingRef.current) {
      node.addEventListener("loadedmetadata", restorePictureInPicture, { once: true });
    }

    return () => {
      node.removeEventListener("enterpictureinpicture", onEnter);
      node.removeEventListener("leavepictureinpicture", onLeave);
      node.removeEventListener("loadedmetadata", restorePictureInPicture);
    };
  }, [url, source, sourceRetryKey, current?.src, isEmbeddedSource, inAppYouTube, pipPlatformSupported]);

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
      if (!latestMenu.current && latestPlaying.current) {
        cursorIdle.current = window.setTimeout(() => {
          cursorIdle.current = null;
          if (latestPlaying.current && !latestLocked.current && !latestMenu.current) setCursorHidden(true);
        }, 2500);
      }
    }
    if (idle.current !== null) window.clearTimeout(idle.current);
    idle.current = null;
    setHidden(false);
    if (latestMenu.current) return;
    if (latestPlaying.current) {
      idle.current = window.setTimeout(() => {
        idle.current = null;
        if (latestPlaying.current && !latestLocked.current && !latestMenu.current) {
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

  const toggleFullscreen = useCallback(async () => {
    if (theater) {
      setTheater(false);
      return;
    }

    setFullscreenError("");

    // Android WebView uses the native immersive-mode bridge because its
    // Fullscreen API support is inconsistent.
    if (window.Anime3rbAndroid) {
      setFullscreen((active) => !active);
      return;
    }

    const player = wrap.current;
    if (!player) return;

    let appWindow: ReturnType<typeof getCurrentWindow> | null = null;
    if (IS_DESKTOP) {
      try {
        appWindow = getCurrentWindow();
      } catch {
        // A regular browser preview has no native Tauri window.
      }
    }

    const confirmNativeState = async (expected: boolean): Promise<boolean> => {
      if (!appWindow) return true;

      // Wry updates the native window in response to DOM fullscreen changes.
      // Allow that event to settle before using the explicit native fallback.
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (await appWindow.isFullscreen() === expected) return true;
        await new Promise((resolve) => window.setTimeout(resolve, 40));
      }
      return false;
    };

    const setNativeFullscreen = async (active: boolean) => {
      if (!appWindow) throw new Error("The native Tauri window is unavailable.");
      await appWindow.setFullscreen(active);
      const confirmed = await appWindow.isFullscreen();
      if (confirmed !== active) {
        throw new Error("Tauri did not confirm the requested fullscreen state.");
      }
      setFullscreen(confirmed);
    };

    // Exit the player element's real DOM fullscreen mode first. On Windows,
    // Tauri/Wry mirrors this transition to the host window automatically.
    if (document.fullscreenElement === player) {
      try {
        await document.exitFullscreen();
        if (appWindow && !(await confirmNativeState(false))) {
          await setNativeFullscreen(false);
        }
        setFullscreen(false);
        return;
      } catch (error) {
        // If the DOM exit path fails, continue with the verified native path.
        if (appWindow) {
          try {
            await setNativeFullscreen(false);
            return;
          } catch (nativeError) {
            console.error("Unable to exit player fullscreen.", { error, nativeError });
          }
        } else {
          console.error("Unable to exit player fullscreen.", error);
        }
        setFullscreenError("Fullscreen could not be closed. Press Escape and try again.");
        return;
      }
    }

    // A previous native fallback may be active without a DOM fullscreen
    // element. Use the last confirmed UI state to leave it before entering again.
    if (fullscreen && !document.fullscreenElement && appWindow) {
      try {
        if (await appWindow.isFullscreen()) {
          await setNativeFullscreen(false);
          return;
        }
        setFullscreen(false);
      } catch (error) {
        console.error("Unable to read the native fullscreen state.", error);
      }
    }

    // Primary path: call requestFullscreen before awaiting anything else so
    // the click's transient user activation is still available to the browser.
    // Wry forwards this DOM transition to the native Tauri host window on Windows.
    let domFullscreenError: unknown = null;
    if (typeof player.requestFullscreen === "function") {
      try {
        await player.requestFullscreen({ navigationUI: "hide" });
        if (document.fullscreenElement !== player) {
          throw new Error("The player did not become the active fullscreen element.");
        }

        if (appWindow && !(await confirmNativeState(true))) {
          // Older or customized WebView runtimes may fullscreen only the DOM.
          // Explicitly enter native fullscreen, then verify that the OS accepted it.
          await setNativeFullscreen(true);
        } else {
          setFullscreen(true);
        }
        return;
      } catch (error) {
        domFullscreenError = error;
      }
    } else {
      domFullscreenError = new Error("The WebView does not expose the Fullscreen API.");
    }

    // Compatibility fallback for a WebView that rejects the DOM Fullscreen API.
    if (appWindow) {
      try {
        await setNativeFullscreen(true);
        return;
      } catch (nativeError) {
        console.error("Both DOM and native fullscreen paths failed.", {
          domFullscreenError,
          nativeError,
        });
        setFullscreenError("Fullscreen is unavailable. The app window rejected the fullscreen request.");
        return;
      }
    }

    console.error("The browser rejected the player fullscreen request.", domFullscreenError);
    setFullscreenError("Fullscreen is unavailable in this window.");
  }, [fullscreen, theater]);

  const showVolumeLevel = useCallback((hideLater: boolean) => {
    const node = video.current;
    if (!node) return;
    if (volumeFeedbackTimer.current !== null) window.clearTimeout(volumeFeedbackTimer.current);
    volumeFeedbackTimer.current = null;
    setVolumeFeedback({ shown: true, level: node.muted ? 0 : Math.round(node.volume * 100) });
    if (!hideLater) return;
    volumeFeedbackTimer.current = window.setTimeout(() => {
      volumeFeedbackTimer.current = null;
      setVolumeFeedback((current) => ({ ...current, shown: false }));
    }, 900);
  }, []);

  const goToNext = useCallback(() => {
    if (latestLocked.current || !next) return;
    armEpisodeAutoplay(next.url);
    onNext(next);
  }, [next, onNext]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const isSeekSlider = Boolean(target?.closest(".seek"));
      // A clicked player button keeps focus, which used to swallow every
      // shortcut (or let Space press that button again: exit fullscreen, seek
      // back again). Buttons on the player bar take the shortcuts; menus and
      // other controls keep their own keys.
      const isPlayerButton = Boolean(
        target?.closest("button") &&
        wrap.current?.contains(target) &&
        !target.closest(".settings, [role='menu'], [role='dialog']"),
      );
      if (
        latestLocked.current ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (target && !isSeekSlider && !isPlayerButton &&
          target.closest(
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
        wake();
        toggle();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        wake();
        seekBy(-5);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        wake();
        seekBy(5);
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const node = video.current;
        const rect = wrap.current?.getBoundingClientRect();
        if (!node || !rect) return;
        // Once the page is scrolled past the video, the arrows scroll it.
        const middle = rect.top + rect.height / 2;
        if (middle < 0 || middle > window.innerHeight) return;
        event.preventDefault();
        wake();
        const up = event.key === "ArrowUp";
        // Down on a muted video has nothing to lower and keeps its level.
        if (up || !node.muted) {
          const level = (node.muted ? 0 : Math.round(node.volume * 100)) + (up ? 5 : -5);
          node.volume = Math.min(100, Math.max(0, level)) / 100;
          node.muted = node.volume === 0;
          syncVolume();
        }
        showVolumeLevel(true);
      } else if (key === "n" && event.shiftKey) {
        if (event.repeat || !next) return;
        event.preventDefault();
        wake();
        goToNext();
      } else if (key === "f") {
        if (event.repeat) return;
        event.preventDefault();
        wake();
        void toggleFullscreen();
      } else if (key === "m") {
        if (event.repeat) return;
        event.preventDefault();
        if (!video.current) return;
        wake();
        video.current.muted = !video.current.muted;
        showVolumeLevel(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goToNext, next, seekBy, showVolumeLevel, syncVolume, toggle, toggleFullscreen, wake]);

  useEffect(() => {
    const onFull = () => {
      const active = document.fullscreenElement === wrap.current ||
        (theater && document.fullscreenElement === document.documentElement);
      setFullscreen(active);
      if (active) setFullscreenError("");
    };
    document.addEventListener("fullscreenchange", onFull);
    return () => document.removeEventListener("fullscreenchange", onFull);
  }, [theater]);

  // Native fullscreen can also be exited with Escape or the window manager.
  // Tauri reports that transition as a resize, so re-read the actual native state.
  useEffect(() => {
    if (!IS_DESKTOP) return;

    let appWindow: ReturnType<typeof getCurrentWindow>;
    try {
      appWindow = getCurrentWindow();
    } catch {
      // Browser previews expose mocked IPC, not a native Tauri window.
      return;
    }

    let disposed = false;
    let stopListening: (() => void) | null = null;
    const syncNativeFullscreen = async () => {
      try {
        const nativeActive = await appWindow.isFullscreen();
        const domActive = document.fullscreenElement === wrap.current;
        if (!disposed) setFullscreen(nativeActive || domActive);
      } catch {
        // The window can disappear while the app is closing.
      }
    };

    // Window events are optional in browser-mode previews. Handle both
    // synchronous setup errors and asynchronous listener-registration failures.
    try {
      void appWindow.onResized(() => {
        void syncNativeFullscreen();
      }).then((stop) => {
        if (disposed) stop();
        else stopListening = stop;
      }).catch(() => {});
    } catch {
      // The native window event source is unavailable in browser previews.
    }
    void syncNativeFullscreen();

    return () => {
      disposed = true;
      stopListening?.();
    };
  }, []);

  // Lock the document viewport while native desktop fullscreen is active.
  // useLayoutEffect prevents a scrollbar flash between the window resize and paint.
  useLayoutEffect(() => {
    if (!IS_DESKTOP) return;
    setPlayerFullscreenScrollLock(fullscreen);
    return () => setPlayerFullscreenScrollLock(false);
  }, [fullscreen]);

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

  // The keyboard's media keys and the system's controls work the video, not the
  // song paused behind it.
  const mediaKeys = useRef({ setWanted, seekBy, goToNext });
  mediaKeys.current = { setWanted, seekBy, goToNext };
  useEffect(() => setScreenPlayer({
    play: () => mediaKeys.current.setWanted(true),
    pause: () => mediaKeys.current.setWanted(false),
    seekBy: (seconds) => mediaKeys.current.seekBy(seconds),
    next: () => mediaKeys.current.goToNext(),
  }), []);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    try {
      session.metadata = new MediaMetadata({
        title: isMediaOnly ? animeName : `Episode ${episode.number}`,
        artist: isMediaOnly ? "" : animeName,
        ...(animeImage.startsWith("https://") ? { artwork: [{ src: animeImage }] } : {}),
      });
      // The last song's length would stay on the bar.
      session.setPositionState();
    } catch {
      // Older webviews have part of it.
    }
  }, [animeName, animeImage, episode.number, isMediaOnly]);
  useEffect(() => {
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing]);

  const leaveFullscreen = useRef(() => {});
  leaveFullscreen.current = () => {
    if (theater) setTheater(false);
    else if (fullscreen) void toggleFullscreen();
  };

  useLayoutEffect(() => {
    if (!contextMenuAt) return;
    return registerBackDismissal(closeContextMenu, BACK_DISMISSAL_PRIORITY.playerContextMenu);
  }, [contextMenuAt, closeContextMenu]);

  useLayoutEffect(() => {
    if (!menu) return;
    return registerBackDismissal(() => {
      setMenu(false);
      setSettingsPage("main");
      settingsButton.current?.focus();
    }, BACK_DISMISSAL_PRIORITY.playerMenu);
  }, [menu]);

  useLayoutEffect(() => {
    if (!fullscreen && !theater) return;
    return registerBackDismissal(() => leaveFullscreen.current(), BACK_DISMISSAL_PRIORITY.playerFullscreen);
  }, [fullscreen, theater]);

  // One Escape press dismisses only the highest-priority player layer.
  useLayoutEffect(() => {
    if (!IS_DESKTOP || (!menu && !fullscreen && !theater && !contextMenuAt)) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !dismissTopmostBackDismissal()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [menu, fullscreen, theater, contextMenuAt]);

  useEffect(() => onSleepStop(() => {
    video.current?.pause();
    // Another site's player may not listen, so its frame goes away.
    setSleepStopped(true);
    if (!video.current) reportExternalPlaybackState(false);
    leaveFullscreen.current();
  }), [reportExternalPlaybackState]);

  useEffect(() => () => {
    window.Anime3rbAndroid?.setPlayerUiState(false);
    window.Anime3rbAndroid?.setPlayerPlaybackActive(false);
  }, []);

  usePressOutside(menu, [settingsRoot], () => {
    setMenu(false);
    setSettingsPage("main");
  });
  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      keepTabInside(event, settingsPanel.current);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMenu(false);
        setSettingsPage("main");
        settingsButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const firstAction = settingsPanel.current?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    firstAction?.focus();
  }, [menu, settingsPage]);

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

  const seekTo = useCallback((targetTime: number) => {
    const node = video.current;
    const total = Number.isFinite(node?.duration) && (node?.duration ?? 0) > 0
      ? node!.duration
      : duration;
    if (!node || latestLocked.current || !Number.isFinite(targetTime) || !Number.isFinite(total) || total <= 0) {
      return;
    }
    const next = Math.min(Math.max(0, targetTime), total);
    node.currentTime = next;
    setTime(next);
  }, [duration, setTime]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (latestLocked.current) return;
    const wasHidden = hidden;
    pointerType.current = event.pointerType;
    if (event.pointerType === "touch" && wasHidden &&
        !(event.target as HTMLElement).closest(".pills, .unlock")) {
      revealTapUntil.current = Date.now() + 700;
    }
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
      revealOnly: wasHidden,
    };
    touchGesture.current = side === "right"
      ? { pointerId: event.pointerId, startY: event.clientY, startVolume: video.current?.muted ? 0 : video.current?.volume ?? volume, active: false }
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
          showVolumeLevel(false);
        }
        return;
      }
    }
    wake();
  };

  const endVolumeSwipe = (pointerId: number) => {
    const gesture = touchGesture.current;
    if (gesture?.pointerId !== pointerId) return;
    touchGesture.current = null;
    if (gesture.active) showVolumeLevel(true);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    endVolumeSwipe(event.pointerId);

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
      // A tap that only revealed hidden controls must not pause or play.
      if (tap.revealOnly) return;
      // Like other phone players, a tap puts the controls away again and the
      // centre button pauses. Wait out the double-tap window first, so the
      // second tap can seek.
      if (tapTimer.current !== null) window.clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => {
        tapTimer.current = null;
        lastTouch.current = null;
        if (!latestLocked.current && latestPlaying.current && !latestMenu.current) setHidden(true);
      }, DOUBLE_TAP_MS);
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    endVolumeSwipe(event.pointerId);
    if (tapCandidate.current?.pointerId === event.pointerId) tapCandidate.current = null;
    if (tapTimer.current !== null) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
    lastTouch.current = null;
  };

  useEffect(() => () => {
    if (seekFeedbackTimer.current !== null) window.clearTimeout(seekFeedbackTimer.current);
    if (volumeFeedbackTimer.current !== null) window.clearTimeout(volumeFeedbackTimer.current);
    if (tapTimer.current !== null) window.clearTimeout(tapTimer.current);
  }, []);

  // Do not force focus onto the entire player after a touch.
  // The window-level keyboard handler already supports player shortcuts,
  // and focusing this large container triggers Android WebView focus feedback.

  const glowCanvas = ambient && (
    <canvas ref={glow} className="ambient-glow" data-lite={IS_DESKTOP ? undefined : "true"} width={32} height={18} aria-hidden="true" />
  );
  // Inside .app the glow paints above the app background; in #root it sat
  // behind that opaque background and never showed.
  const glowPortalTarget = document.querySelector(".app") ?? document.getElementById("root") ?? document.body;

  return (
    <>
      {glowCanvas && createPortal(glowCanvas, glowPortalTarget)}
      {contextMenuAt && (
        <ContextMenu
          x={contextMenuAt.x}
          y={contextMenuAt.y}
          label="Player actions"
          onClose={closeContextMenu}
          items={[
            { label: playing ? "Pause" : "Play", icon: playing ? "pause" : "play", onSelect: () => toggle() },
            {
              label: muted ? "Unmute" : "Mute",
              icon: muted ? "volume" : "volume-mute",
              onSelect: () => {
                const node = video.current;
                if (!node) return;
                node.muted = !node.muted;
                syncVolume();
              },
            },
            ...(pipSupported ? [{
              label: pipActive ? "Exit picture in picture" : "Picture in picture",
              icon: "pip" as const,
              onSelect: () => {
                const node = video.current;
                if (!node) return;
                pipRestorePendingRef.current = false;
                void (document.pictureInPictureElement === node
                  ? document.exitPictureInPicture()
                  : node.requestPictureInPicture()).catch(() => {
                  pipActiveRef.current = document.pictureInPictureElement === node;
                  setPipActive(pipActiveRef.current);
                });
              },
            }] : []),
            ...(cinemaAvailable || theater ? [{ label: theater ? "Exit theater mode" : "Theater mode", icon: "cinema" as const, onSelect: () => { void toggleTheaterMode(); } }] : []),
            {
              label: fullscreen ? "Exit fullscreen" : "Fullscreen",
              icon: fullscreen ? "fullscreen-exit" : "fullscreen",
              onSelect: () => { void toggleFullscreen(); },
            },
          ]}
        />
      )}
      <div
      ref={wrap}
      className={`player${isEmbeddedSource ? " is-embedded" : ""}${playing ? " is-playing" : ""}${hidden ? " hide" : ""}${cursorHidden ? " cursor-hidden" : ""}${buffering ? " is-buffering" : ""}${theater ? " theater" : ""}${fullscreen && !theater && (IS_DESKTOP || window.Anime3rbAndroid) ? " is-native-fullscreen" : ""}${menu ? " has-open-menu" : ""}${locked ? " is-locked" : ""}`}
      role="region"
      aria-label={isMediaOnly ? `Video player: ${animeName}` : `Video player: ${animeName}, episode ${episode.number}`}
      tabIndex={-1}
      onFocusCapture={() => wake()}
      onPointerDown={handlePointerDown}
      onClickCapture={(event) => {
        if (Date.now() >= revealTapUntil.current) return;
        revealTapUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => {
        // The first click of the pair paused and the second resumed. On touch a
        // double tap seeks instead.
        if (latestLocked.current || pointerType.current === "touch") return;
        const target = event.target as HTMLElement;
        if (!target.closest(".center") && target.closest("button, input, .controls, .player-error")) return;
        void toggleFullscreen();
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={(event) => {
        // The app's own menu replaces the WebView's (Save video as, Inspect…).
        event.preventDefault();
        if (isEmbeddedSource || latestLocked.current) return;
        if ((event.target as Element).closest(".settings, .controls input")) return;
        setContextMenuAt(contextMenuPoint(event));
      }}
    >
      {isEmbeddedSource && current?.target?.type === "embed" ? (
        sleepStopped ? (
          <div className="player-error">
            <p>Stopped by Sleep mode.</p>
            <button className="btn player-error-retry" type="button" onClick={() => setSleepStopped(false)}>Play again</button>
          </div>
        ) : <EmbeddedPlayer
          key={`${url}:${source}:${sourceRetryKey}`}
          sleep={sleep}
          onVolumeSet={keepSleepVolume}
          target={current.target}
          title={isMediaOnly ? animeName : `${animeName}, episode ${episode.number}`}
          episodeUrl={url}
          startAt={embedStart()}
          onProgress={(position, total, forceSave, episodeUrl) => media.reportExternalProgress(position, total, forceSave, episodeUrl)}
          onPlaybackStateChange={(state) => {
            media.reportExternalPlaybackState(state === "playing");
            if (state === "playing") handledEndedEpisodeRef.current = null;
            if (state === "ended") advanceEmbeddedEpisode();
          }}
          onFailed={() => media.reportExternalFailure(source)}
          onChooseServer={serverOptions.length > 1 ? () => {
            setSettingsPage("server");
            setMenu(true);
          } : undefined}
        />
      ) : inAppYouTube && current?.target?.type === "embed" ? (
        <YouTubeVideo
          key={`${url}:${source}:${sourceRetryKey}`}
          ref={video}
          url={current.target.url}
          title={isMediaOnly ? animeName : `${animeName}, episode ${episode.number}`}
          poster={data?.poster}
          onToggle={() => {
            if (!latestLocked.current && pointerType.current !== "touch") toggle();
          }}
          onTrouble={() => setYouTubeTrouble(url)}
        />
      ) : (
        <video
          // Keep the media element stable between episodes so an active PiP
          // window can follow the next episode without being torn down.
          ref={video}
          playsInline
          poster={data?.poster}
          aria-label={isMediaOnly ? animeName : `${animeName}, episode ${episode.number}`}
          onClick={() => {
            if (!latestLocked.current && pointerType.current !== "touch") toggle();
          }}
        >
          {subtitleObjectUrl && selectedSubtitleChoice?.kind === "external" && (
            <track
              id="anime3rb-external-subtitle-track"
              kind="subtitles"
              src={subtitleObjectUrl}
              srcLang={selectedSubtitleChoice.language || "und"}
              label={selectedSubtitleChoice.label || selectedSubtitleChoice.language || "Subtitles"}
              default
              onLoad={(event) => { event.currentTarget.track.mode = "showing"; }}
              onError={() => setSubtitleError("Could not activate this subtitle track in the current WebView.")}
            />
          )}
        </video>
      )}

      {IS_DESKTOP && <div className={`sleep-dim${sleep.active && sleep.dim ? " is-on" : ""}`} aria-hidden="true" />}

      {error && (
        <div className="player-error" role="alert">
          <p>{error}</p>
          <button className="btn player-error-retry" type="button" onClick={reloadEpisode}>
            Try again
          </button>
        </div>
      )}
      {!isEmbeddedSource && (
        <div className="player-mobile-time" aria-hidden="true">
          {formatTime(time)} / {formatTime(duration)}
        </div>
      )}
      {/* Full screen hides the page's own title. */}
      {fullscreen && (
        <div className="player-heading" dir="auto" aria-hidden="true">
          <span>{animeName}</span>
          {!isMediaOnly && <span>Episode {episode.number}</span>}
        </div>
      )}
      {playbackMessage && <div className="player-error player-message" role="status">{playbackMessage}</div>}
      {fullscreenError && <div className="player-error player-message" role="alert">{fullscreenError}</div>}
      {!data && !error && (
        <div className="spinner is-visible" role="status" aria-label="Loading video">
          <span className="spinner-inner" aria-hidden="true">
            {SPINNER_SPOKES.map((spoke) => (
              <i key={spoke} className="spinner-spoke" style={{ "--spoke": spoke } as React.CSSProperties} />
            ))}
          </span>
        </div>
      )}
      {data && buffering && (
        <div className="spinner" role="status" aria-label="Buffering video">
          <span className="spinner-inner" aria-hidden="true">
            {SPINNER_SPOKES.map((spoke) => (
              <i key={spoke} className="spinner-spoke" style={{ "--spoke": spoke } as React.CSSProperties} />
            ))}
          </span>
        </div>
      )}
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
      <div
        className={`volume-feedback${volumeFeedback.shown ? " is-shown" : ""}`}
        style={{ "--level": volumeFeedback.level / 100 } as React.CSSProperties}
        aria-hidden="true"
      >
        <span>{volumeFeedback.level}%</span>
        <i />
        <Icon name={volumeFeedback.level === 0 ? "volume-mute" : "volume"} size={20} />
      </div>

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
            onClick={goToNext}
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
            value={seekPreview ?? Math.min(time, duration || 0)}
            aria-label="Seek"
            aria-valuetext={formatTime(seekPreview ?? time) + " of " + formatTime(duration)}
            onPointerDown={(event) => {
              seekDrag.current = true;
              setSeekPreview(Number(event.currentTarget.value));
            }}
            onPointerUp={(event) => {
              if (!seekDrag.current) return;
              seekDrag.current = false;
              seekTo(Number(event.currentTarget.value));
              setSeekPreview(null);
            }}
            onPointerCancel={() => {
              seekDrag.current = false;
              setSeekPreview(null);
            }}
            onBlur={(event) => {
              if (!seekDrag.current) return;
              seekDrag.current = false;
              seekTo(Number(event.currentTarget.value));
              setSeekPreview(null);
            }}
            onChange={(event) => {
              const targetTime = Number(event.currentTarget.value);
              if (seekDrag.current) {
                if (Number.isFinite(targetTime)) setSeekPreview(targetTime);
                return;
              }
              seekTo(targetTime);
            }}
          />
          <div className="chapters" aria-hidden="true">
            <i
              style={{
                background:
                  "linear-gradient(to right, #ffffff 0 " + playedPercent + "%, " +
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
            className="btn play-toggle"
            type="button"
            onClick={toggle}
            aria-label={ended ? "Replay" : playing ? "Pause" : "Play"}
            title={`${ended ? "Replay" : playing ? "Pause" : "Play"} (Space)`}
          >
            <Icon name={playing ? "pause" : ended ? "refresh" : "play"} />
          </button>
          {next && (
            <button
              className="btn next-toggle"
              type="button"
              onClick={goToNext}
              aria-label="Next episode"
              title={`Next: ${next.name || `Episode ${next.number}`} (Shift+N)`}
            >
              <Icon name="skip-next" />
            </button>
          )}
          <button className="btn seek-back" type="button" onClick={() => seekBy(-10)} aria-label="Back 10 seconds" title="Back 10 seconds">
            <Icon name="rewind-back-10" />
          </button>
          <button className="btn seek-forward" type="button" onClick={() => seekBy(10)} aria-label="Forward 10 seconds" title="Forward 10 seconds">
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
              title={`${muted ? "Unmute" : "Mute"} (M)`}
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
          {/* In the row with a mouse; on touch screens, the top corner. */}
          <div className="player-tools">
          {sleep.active && (
            <button
              className="btn sleep-chip"
              type="button"
              onClick={() => {
                setSettingsPage("sleep");
                setMenu(true);
              }}
              aria-label={`Sleep mode: volume ${Math.round(volume * 100)}%, ${sleep.episodes} of ${sleep.limit} episodes`}
              title="Sleep mode"
            >
              <Icon name="moon" size={16} />
              <span>{sleep.episodes}/{sleep.limit}</span>
            </button>
          )}
          {(cinemaAvailable || theater) && (
            <button
              className="btn theater-toggle"
              type="button"
              onClick={() => { void toggleTheaterMode(); }}
              aria-label="Theater mode"
              title={theater ? "Exit theater mode" : "Theater mode"}
              aria-pressed={theater}
            >
              <Icon name="cinema" />
            </button>
          )}
          {/* Controls that cannot work here are hidden rather than shown disabled. */}
          {pipSupported && (
          <button
            className="btn pip-toggle"
            type="button"
            title={pipActive ? "Exit picture in picture" : "Picture in picture"}
            onClick={async () => {
              const node = video.current;
              if (!node || !pipSupported || isEmbeddedSource) return;
              pipRestorePendingRef.current = false;
              try {
                if (document.pictureInPictureElement === node) await document.exitPictureInPicture();
                else await node.requestPictureInPicture();
              } catch {
                pipActiveRef.current = document.pictureInPictureElement === node;
                setPipActive(pipActiveRef.current);
                setMenu(false);
              }
            }}
            aria-label="Picture in picture"
            aria-pressed={pipActive}
          >
            <Icon name="pip" />
          </button>
          )}
          <div className="settings" ref={settingsRoot}>
            <button
              ref={settingsButton}
              className="btn"
              type="button"
              onClick={() => {
                setSettingsPage("main");
                setMenu(!menu);
              }}
              aria-label="Settings"
              title="Settings"
              aria-haspopup="dialog"
              aria-expanded={menu}
              aria-controls="player-settings-panel"
            >
              <Icon name="settings" />
            </button>
            <div
              ref={settingsPanel}
              id="player-settings-panel"
              className="panel"
              role="dialog"
              aria-modal="true"
              aria-label={
                settingsPage === "quality"
                  ? "Quality settings"
                  : settingsPage === "speed"
                    ? "Playback speed settings"
                    : settingsPage === "server"
                      ? "Server settings"
                      : settingsPage === "tracks"
                        ? "Track settings"
                        : settingsPage === "transcript"
                          ? "Transcript"
                          : settingsPage === "sleep"
                            ? "Sleep mode settings"
                            : "Player settings"
              }
              hidden={!menu}
            >
              {settingsPage === "main" ? (
                <>
                  {!inAppYouTube && <button
                    className="option cinematic-option"
                    type="button"
                    role="switch"
                    aria-label="Cinematic light"
                    aria-checked={ambientOn}
                    onClick={() => {
                      const next = !ambientOn;
                      setAmbient(next);
                      writeAmbientPreference(next);
                    }}
                  >
                    <span>Cinematic light</span>
                    <ToggleSwitch on={ambientOn} />
                  </button>}
                  {IS_DESKTOP && !inAppYouTube && (
                    <button
                      className="option cinematic-option"
                      type="button"
                      role="switch"
                      aria-label="Desktop window halo"
                      aria-checked={haloOn}
                      onClick={() => {
                        const next = !haloOn;
                        setDesktopHalo(next);
                        writeDesktopHaloPreference(next);
                      }}
                    >
                      <span>Desktop window halo</span>
                      <ToggleSwitch on={haloOn} />
                    </button>
                  )}
                  <button
                    className="option settings-navigation"
                    type="button"
                    onClick={() => setSettingsPage("sleep")}
                    aria-label="Open Sleep mode settings"
                  >
                    <span>Sleep mode</span>
                    <span className="settings-value">{sleep.settings.enabled ? "On" : "Off"}</span>
                    <Icon name="chevron-right" size={16} />
                  </button>
                  {!isEmbeddedSource && (
                    <button
                      className="option settings-navigation"
                      type="button"
                      onClick={() => setSettingsPage("speed")}
                      aria-label="Open playback speed settings"
                    >
                      <span>Playback speed</span>
                      <span className="settings-value">{formatPlaybackRate(playbackRate)}</span>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  {serverOptions.length > 1 && (
                    <button
                      className="option settings-navigation"
                      type="button"
                      onClick={() => setSettingsPage("server")}
                      aria-label="Open server settings"
                    >
                      <span>Server</span>
                      <span className="settings-value">{currentServer?.displayName ?? ""}</span>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  {trackControlsAvailable && (
                    <button
                      className="option settings-navigation"
                      type="button"
                      onClick={() => setSettingsPage("tracks")}
                      aria-label="Open subtitle and audio track settings"
                    >
                      <span>Subtitles and audio</span>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  {!isEmbeddedSource && transcriptCues.length > 0 && (
                    <button
                      className="option settings-navigation"
                      type="button"
                      onClick={() => setSettingsPage("transcript")}
                      aria-label="Open transcript"
                    >
                      <span>Transcript</span>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  <button
                    className="option settings-navigation"
                    type="button"
                    onClick={() => setSettingsPage("quality")}
                    aria-label="Open quality settings"
                  >
                    <span>Quality</span>
                    {currentQualityLabel && <span className="settings-value">{currentQualityLabel}</span>}
                    <Icon name="chevron-right" size={16} />
                  </button>
                </>
              ) : settingsPage === "sleep" ? (
                <>
                  <div className="panel-header">
                    <button className="panel-back" type="button" onClick={() => setSettingsPage("main")} aria-label="Back to settings">
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">Sleep mode</span>
                  </div>
                  <button
                    className="option cinematic-option"
                    type="button"
                    role="switch"
                    aria-label="Sleep mode"
                    aria-checked={sleep.settings.enabled}
                    onClick={() => setSleepSettings({ enabled: !sleep.settings.enabled })}
                  >
                    <span>Sleep mode</span>
                    <ToggleSwitch on={sleep.settings.enabled} />
                  </button>
                  {sleep.active && (
                    <>
                      <span className="panel-empty sleep-status">
                        {sleep.episodes} of {sleep.limit} {sleep.limit === 1 ? "episode" : "episodes"} finished
                        <br />
                        {sleep.fading
                          ? isEmbeddedSource
                            ? "This source may control its own volume"
                            : `Volume ${Math.round(volume * 100)}%, getting quieter`
                          : "Volume stays where you set it"}
                      </span>
                      <button
                        className="option"
                        type="button"
                        onClick={() => {
                          endSleepSession();
                          setMenu(false);
                          setSettingsPage("main");
                          settingsButton.current?.focus();
                        }}
                      >
                        <span>End for tonight</span>
                      </button>
                    </>
                  )}
                </>
              ) : settingsPage === "speed" ? (
                <>
                  <div className="panel-header">
                    <button
                      className="panel-back"
                      type="button"
                      onClick={() => setSettingsPage("main")}
                      aria-label="Back to settings"
                    >
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">Playback speed</span>
                  </div>
                  <div className="playback-speed-options" role="radiogroup" aria-label="Playback speed">
                    {PLAYBACK_RATES.map((rate) => (
                      <button
                        key={rate}
                        className={`option${rate === playbackRate ? " is-selected" : ""}`}
                        type="button"
                        role="radio"
                        aria-checked={rate === playbackRate}
                        aria-label={`Set playback speed to ${formatPlaybackRate(rate)}`}
                        onClick={() => {
                          setPlaybackRate(rate);
                          setPlaybackSpeedError("");
                          setMenu(false);
                          setSettingsPage("main");
                          settingsButton.current?.focus();
                        }}
                      >
                        <span>{formatPlaybackRate(rate)}{rate === DEFAULT_PLAYBACK_RATE ? " (Normal)" : ""}</span>
                        {rate === playbackRate ? <Icon name="check" size={16} /> : null}
                      </button>
                    ))}
                  </div>
                  {playbackSpeedError && <span className="panel-empty" role="status">{playbackSpeedError}</span>}
                </>
              ) : settingsPage === "server" ? (
                <>
                  <div className="panel-header">
                    <button
                      className="panel-back"
                      type="button"
                      onClick={() => setSettingsPage("main")}
                      aria-label="Back to settings"
                    >
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">Server</span>
                  </div>
                  <div className="playback-speed-options" role="radiogroup" aria-label="Playback server">
                    {serverOptions.map((server) => {
                      const selected = currentServer?.key === server.key;
                      const failed = server.sourceIndices.every((index) => failedSources.includes(index));
                      const serverIndex = preferredSourceIndexForServer(
                        data?.sources ?? [],
                        server,
                        /Android/i.test(navigator.userAgent || ""),
                      );
                      if (serverIndex < 0) return null;
                      return (
                        <button
                          key={server.key}
                          className={`option${selected ? " is-selected" : ""}${failed ? " is-failed" : ""}`}
                          type="button"
                          role="radio"
                          aria-label={`Use server ${server.displayName}`}
                          aria-checked={selected}
                          onClick={() => {
                            selectSource(serverIndex);
                            setMenu(false);
                            setSettingsPage("main");
                            settingsButton.current?.focus();
                          }}
                        >
                          <span>{server.displayName}</span>
                          {failed
                            ? <span className="option-status">Failed</span>
                            : selected ? <Icon name="check" size={16} /> : null}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : settingsPage === "tracks" ? (
                <>
                  <div className="panel-header">
                    <button className="panel-back" type="button" onClick={() => setSettingsPage("main")} aria-label="Back to settings">
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">Subtitles and audio</span>
                  </div>
                  {subtitleChoices.length > 0 && (
                    <>
                      <div className="panel-label">Subtitles</div>
                      <div className="playback-speed-options" role="radiogroup" aria-label="Subtitle language">
                        <button
                          className={`option${selectedSubtitleId === null ? " is-selected" : ""}`}
                          type="button"
                          role="radio"
                          aria-checked={selectedSubtitleId === null}
                          onClick={() => chooseSubtitle(null)}
                        >
                          <span>Off</span>
                          {selectedSubtitleId === null ? <Icon name="check" size={16} /> : null}
                        </button>
                        {subtitleChoices.map((track) => (
                          <button
                            key={track.id}
                            className={`option${selectedSubtitleId === track.id ? " is-selected" : ""}`}
                            type="button"
                            role="radio"
                            aria-checked={selectedSubtitleId === track.id}
                            onClick={() => chooseSubtitle(track.id)}
                          >
                            <span>{track.label || track.language || "Subtitles"}</span>
                            {selectedSubtitleId === track.id ? <Icon name="check" size={16} /> : null}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {audioChoices.length > 0 && (
                    <>
                      <div className="panel-label">Audio</div>
                      <div className="playback-speed-options" role="radiogroup" aria-label="Audio language">
                        {audioChoices.map((track) => (
                          <button
                            key={track.id}
                            className={`option${selectedAudioId === track.id ? " is-selected" : ""}`}
                            type="button"
                            role="radio"
                            aria-checked={selectedAudioId === track.id}
                            onClick={() => chooseAudio(track.id)}
                          >
                            <span>{track.label || track.language || "Audio"}</span>
                            {selectedAudioId === track.id ? <Icon name="check" size={16} /> : null}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {subtitleError && <span className="panel-empty" role="alert">{subtitleError}</span>}
                </>
              ) : settingsPage === "transcript" ? (
                <>
                  <div className="panel-header">
                    <button className="panel-back" type="button" onClick={() => setSettingsPage("main")} aria-label="Back to settings">
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">{providerTranscript?.label || "Transcript"}</span>
                  </div>
                  <div className="transcript-cues" role="group" aria-label="Transcript cues">
                    {transcriptCues.length === 0 && (
                      <span className="panel-empty">No transcript is available for this episode.</span>
                    )}
                    {transcriptCues.map((cue, index) => {
                      const active = time >= cue.start && time < cue.end;
                      return (
                        <button
                          key={`${cue.start}:${index}`}
                          ref={active ? activeTranscriptCue : undefined}
                          className={`option transcript-cue${active ? " is-selected" : ""}`}
                          type="button"
                          aria-current={active ? "true" : undefined}
                          onClick={() => {
                            const node = video.current;
                            if (!node || !Number.isFinite(cue.start)) return;
                            node.currentTime = cue.start;
                            node.play().catch(() => {});
                          }}
                        >
                          <span className="transcript-time">{formatTime(cue.start)}</span>
                          <span>{cue.text}</span>
                        </button>
                      );
                    })}
                  </div>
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
                      <Icon name="chevron-right" size={16} />
                    </button>
                    <span className="panel-title">Quality</span>
                  </div>
                  {showNativeQualities ? (
                    <section
                      className="playback-server-group"
                      aria-label={`Qualities from ${currentServer?.displayName ?? "stream"}`}
                    >
                      <div className="playback-server-group-title">{currentServer?.displayName ?? "Stream"}</div>
                      <button
                        className={`option${hlsLevel < 0 ? " is-selected" : ""}`}
                        type="button"
                        aria-pressed={hlsLevel < 0}
                        aria-label="Automatic quality"
                        onClick={() => {
                          selectHlsLevel(-1);
                          setMenu(false);
                          setSettingsPage("main");
                          settingsButton.current?.focus();
                        }}
                      >
                        <span>Auto</span>
                        {hlsLevel < 0 ? <Icon name="check" size={16} /> : null}
                      </button>
                      {nativeQualityOptions.map((level) => (
                        <button
                          key={level.index}
                          className={`option${hlsLevel === level.index ? " is-selected" : ""}`}
                          type="button"
                          aria-pressed={hlsLevel === level.index}
                          aria-label={`Set quality ${level.label}`}
                          onClick={() => {
                            selectHlsLevel(level.index);
                            setMenu(false);
                            setSettingsPage("main");
                            settingsButton.current?.focus();
                          }}
                        >
                          <span>{level.label}</span>
                          {hlsLevel === level.index ? <Icon name="check" size={16} /> : null}
                        </button>
                      ))}
                    </section>
                  ) : serverOptions.length ? serverOptions.map((server) => (
                    <section
                      className="playback-server-group"
                      key={server.key}
                      aria-label={`Qualities from ${server.displayName}`}
                    >
                      <div className="playback-server-group-title">{server.displayName}</div>
                      {server.sourceIndices.map((index) => {
                        const item = data?.sources[index];
                        if (!item) return null;
                        return (
                          <button
                            key={item.src}
                            className={`option${index === source ? " is-selected" : ""}${item.premium ? " is-premium" : ""}${failedSources.includes(index) ? " is-failed" : ""}`}
                            type="button"
                            aria-pressed={index === source}
                            onClick={() => {
                              selectSource(index);
                              setMenu(false);
                              setSettingsPage("main");
                              settingsButton.current?.focus();
                            }}
                          >
                            <span>{item.premium && !/premium/i.test(sourceQualityLabel(item)) ? `${sourceQualityLabel(item)} Premium` : sourceQualityLabel(item)}</span>
                            {failedSources.includes(index)
                              ? <span className="option-status">Failed</span>
                              : index === source ? <Icon name="check" size={16} /> : null}
                          </button>
                        );
                      })}
                    </section>
                  )) : <span className="panel-empty">No quality sources available</span>}
                </>
              )}
            </div>
          </div>
          <button className="btn lock-toggle" type="button" onClick={lockControls} aria-label="Lock controls" aria-pressed={locked} title="Lock controls">
            <Icon name="lock" />
          </button>
          </div>
          <button
            className="btn fullscreen-toggle"
            type="button"
            onClick={() => { void toggleFullscreen(); }}
            aria-label="Fullscreen"
            title={`${fullscreen ? "Exit fullscreen" : "Fullscreen"} (F)`}
          >
            <Icon name={fullscreen ? "fullscreen-exit" : "fullscreen"} />
          </button>
        </div>
      </div>
      {locked && (
        <button className="unlock" type="button" onClick={unlockControls} aria-label="Unlock controls" title="Unlock controls">
          <Icon name="unlock" size={18} />
          <span>Unlock</span>
        </button>
      )}
      </div>
    </>
  );
}
