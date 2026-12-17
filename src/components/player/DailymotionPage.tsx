import { useEffect, useRef, useState } from "react";
import { openEpisodePage, type EpisodePageWish } from "../../lib/episode-page";
import { sleepVolume, type SleepState } from "../../lib/sleep-mode";
import { errorText } from "../../lib/text";

/*
 * An episode on Dailymotion's own page, which opens in a window beside the app
 * or over it on phones (lib/episode-page.ts). What is here stands in its place
 * in the player.
 */

type Props = {
  /** `https://www.dailymotion.com/video/<id>`, already checked. */
  url: string;
  title: string;
  episodeUrl: string;
  /** Where the episode was left, in seconds. */
  startAt?: number;
  /** The app's buttons over the video instead of Dailymotion's. */
  appControls?: boolean;
  onNext?: () => void;
  onProgress?: (position: number, duration: number, forceSave?: boolean, episodeUrl?: string) => void;
  onPlaybackStateChange?: (state: "playing" | "paused" | "ended") => void;
  sleep?: Pick<SleepState, "active" | "fading" | "cap" | "startCap">;
  onVolumeSet?: () => void;
};

export function DailymotionPage(props: Props) {
  const { url, title, episodeUrl, startAt = 0, appControls = false, onNext, sleep } = props;
  const latest = useRef(props);
  latest.current = props;
  const start = useRef(startAt);
  const page = useRef<ReturnType<typeof openEpisodePage> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState("");
  const [playing, setPlaying] = useState(false);

  const wish: EpisodePageWish = {
    title,
    controls: appControls,
    // In a window of its own the page draws the app's buttons itself.
    bar: appControls,
    next: Boolean(onNext),
    fade: sleep?.fading ? sleepVolume(1, sleep) : null,
  };
  const wishRef = useRef(wish);
  wishRef.current = wish;

  useEffect(() => {
    let last: { time: number; duration: number } | null = null;
    let said = "";
    let moved = false;
    const say = (state: "playing" | "paused" | "ended") => {
      if (state === said) return;
      said = state;
      setPlaying(state === "playing");
      latest.current.onPlaybackStateChange?.(state);
    };
    const save = () => {
      if (last) latest.current.onProgress?.(last.time, last.duration, true, episodeUrl);
    };
    setProblem("");
    const opened = openEpisodePage(url, start.current, wishRef.current, (state) => {
      if (state.closed) {
        save();
        say("paused");
        if (last) start.current = last.time;
        setProblem("The episode's window was closed.");
        return;
      }
      // Until an ad ends, the episode's time is not its own.
      if (!state.ad && state.time > 0 && state.duration > 0) {
        last = { time: state.time, duration: state.duration };
        latest.current.onProgress?.(state.time, state.duration);
      }
      if (state.volumeSet) latest.current.onVolumeSet?.();
      if (state.ended) say("ended");
      else if (state.ready && !state.ad) say(state.playing ? "playing" : "paused");
      if (state.next && !state.ended && !moved && latest.current.onNext) {
        moved = true;
        latest.current.onNext();
      }
    }, (error) => setProblem(errorText(error)));
    page.current = opened;
    return () => {
      save();
      if (last) start.current = last.time;
      page.current = null;
      opened.close(said === "ended" || moved);
    };
  }, [url, episodeUrl, attempt]);

  useEffect(() => {
    page.current?.update(wishRef.current);
  }, [wish.title, wish.controls, wish.bar, wish.next, wish.fade]);

  return (
    <div className="player-error" role="status">
      <p>{problem || (playing ? "Playing in the episode's own window." : "This episode opens in its own window.")}</p>
      {problem && (
        <button className="btn player-error-retry" type="button" onClick={() => setAttempt((count) => count + 1)}>
          Open it again
        </button>
      )}
    </div>
  );
}
