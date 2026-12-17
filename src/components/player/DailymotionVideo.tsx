import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { DailymotionMedia } from "../../lib/dailymotion-media";
import {
  openEpisodePage,
  type EpisodePagePlace,
  type EpisodePageState,
  type EpisodePageWish,
} from "../../lib/episode-page";
import { errorText } from "../../lib/text";

/*
 * An episode of Dailymotion in the player, on Windows. Dailymotion's page lies
 * inside the app's window, right under the player, and the app's page is
 * see-through there: what shows is its video alone (src-tauri/src/episode-page.js).
 * With the app's controls the page stays under them and answers like a
 * <video> (lib/dailymotion-media.ts). Its own buttons, its ads and its notice
 * about cookies come up above the app's page, where they can be pressed.
 */

type Props = {
  ref: Ref<HTMLVideoElement>;
  /** `https://www.dailymotion.com/video/<id>`, already checked. */
  url: string;
  title: string;
  /** Where the episode was left, in seconds: the page opens there. */
  startAt: number;
  /** The app's controls, instead of Dailymotion's. */
  appControls: boolean;
  fullscreen: boolean;
  onFullscreen: () => void;
  /** Dailymotion's own "next" was pressed: the app's next episode plays. */
  onNext?: () => void;
  onToggle: () => void;
};

/** Long enough for Dailymotion to show its page; then it shows, whatever is on it. */
const REVEAL_LIMIT_MS = 15_000;
/** Raised for its notice, the page goes back under once the pointer leaves it. */
const NOTICE_HOLD_MS = 4_000;

const samePlace = (left: EpisodePagePlace | null, right: EpisodePagePlace) =>
  left !== null && (Object.keys(right) as (keyof EpisodePagePlace)[]).every((key) => left[key] === right[key]);

export function DailymotionVideo({ ref, url, title, startAt, appControls, fullscreen, onFullscreen, onNext, onToggle }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const hole = useRef<HTMLElement>(null);
  const page = useRef<ReturnType<typeof openEpisodePage> | null>(null);
  const media = useMemo(() => new DailymotionMedia((command) => page.current?.run(command)), [url]);
  useImperativeHandle(ref, () => media as unknown as HTMLVideoElement, [media]);

  const [attempt, setAttempt] = useState(0);
  /** Played again from its end: from the start. */
  const fromStart = useRef(false);
  const [shown, setShown] = useState(false);
  const [state, setState] = useState<EpisodePageState | null>(null);
  const [problem, setProblem] = useState("");
  /** The pointer went to Dailymotion's notice: the page comes up for it. */
  const [noticeUp, setNoticeUp] = useState(false);
  const problemRef = useRef(problem);
  problemRef.current = problem;
  const full = useRef(fullscreen);
  full.current = fullscreen;
  const fullscreenAsked = useRef(onFullscreen);
  fullscreenAsked.current = onFullscreen;
  const nextAsked = useRef(onNext);
  nextAsked.current = onNext;
  const app = useMemo(() => (typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".app")), []);

  // Before Dailymotion's page shows its video, it stays under the black of the player.
  const visible = shown && !problem;
  const over = visible && (!appControls || Boolean(state?.ad) || noticeUp);
  const overRef = useRef(over);
  overRef.current = over;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    let pageFull = false;
    let moved = false;
    setShown(false);
    setState(null);
    setProblem("");
    const wish: EpisodePageWish = { title, controls: appControls, bar: false, inside: true, next: false, fade: null };
    const onState = (now: EpisodePageState) => {
      if (now.closed) {
        setProblem("Dailymotion's page closed.");
        return;
      }
      media.receive(now);
      // Dailymotion went on to a video of its own before the end.
      if (now.next && !now.ended && !moved && nextAsked.current) {
        moved = true;
        nextAsked.current();
      }
      setState(now);
      if (now.ready || now.ad || now.notice || now.error) setShown(true);
      if (now.error === "video") setProblem("Dailymotion can't play this episode.");
      // Dailymotion's own full screen button: the app's player follows.
      if (now.fullscreen !== pageFull) {
        pageFull = now.fullscreen;
        if (pageFull !== full.current) fullscreenAsked.current();
      }
    };
    const start = fromStart.current ? 0 : startAt;
    fromStart.current = false;
    const opened = openEpisodePage(url, start, wish, onState, (error) => setProblem(errorText(error)), placeNow());
    page.current = opened;
    const reveal = window.setTimeout(() => setShown(true), REVEAL_LIMIT_MS);
    return () => {
      window.clearTimeout(reveal);
      page.current = null;
      media.close();
      opened.close(media.ended);
    };
    // The episode's page opens once; what changes later is sent to it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, media, attempt]);

  useEffect(() => {
    page.current?.update({ title, controls: appControls, bar: false, inside: true, next: false, fade: null });
  }, [title, appControls]);

  useEffect(() => {
    const replay = () => {
      fromStart.current = true;
      setAttempt((count) => count + 1);
    };
    media.addEventListener("replay", replay);
    return () => media.removeEventListener("replay", replay);
  }, [media]);

  // The app left full screen: so does the page, if it was in it.
  useEffect(() => {
    if (!fullscreen) page.current?.run({ fullscreen: false });
  }, [fullscreen]);

  useEffect(() => {
    if (!noticeUp) return;
    if (!state?.notice) {
      setNoticeUp(false);
      return;
    }
    // The pointer is back in the app's own window, beside the page: it goes under.
    const raised = performance.now();
    const away = () => {
      if (performance.now() - raised > 400) setNoticeUp(false);
    };
    window.addEventListener("pointermove", away, true);
    const back = state.hover ? 0 : window.setTimeout(() => setNoticeUp(false), NOTICE_HOLD_MS);
    return () => {
      window.removeEventListener("pointermove", away, true);
      window.clearTimeout(back);
    };
  }, [noticeUp, state?.notice, state?.hover]);

  /** Where the player is, in the window's pixels. */
  function placeNow(): EpisodePagePlace {
    const box = holder.current?.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    if (!box || box.width < 2 || box.height < 2) return { x: 0, y: 0, width: 0, height: 0, over: false, shown: false };
    let up = overRef.current;
    // Something of the app's lies over the player (a menu): the page goes under it.
    if (up) {
      const points = [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95], [0.5, 0.05], [0.5, 0.95]];
      const player = holder.current!.closest(".player");
      up = points.every(([across, down]) => {
        const hit = document.elementFromPoint(box.left + box.width * across, box.top + box.height * down);
        return !hit || Boolean(player?.contains(hit));
      });
    }
    return {
      x: Math.round(box.left * scale),
      y: Math.round(box.top * scale),
      width: Math.round(box.width * scale),
      height: Math.round(box.height * scale),
      over: up,
      // A problem shows the app's message, which the page would hide.
      shown: document.visibilityState === "visible" && (visibleRef.current || !problemRef.current),
    };
  }

  // The page follows the player as the window and the layout move.
  useEffect(() => {
    let sent: EpisodePagePlace | null = null;
    let frame = 0;
    const follow = () => {
      frame = window.requestAnimationFrame(follow);
      const box = holder.current?.getBoundingClientRect();
      if (box && hole.current) {
        hole.current.style.transform = `translate(${box.left}px, ${box.top}px)`;
        hole.current.style.width = `${box.width}px`;
        hole.current.style.height = `${box.height}px`;
      }
      const place = placeNow();
      if (samePlace(sent, place)) return;
      sent = place;
      page.current?.place(place);
    };
    follow();
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, attempt]);

  // Only the player shows the page; around it the app keeps its background.
  useEffect(() => {
    if (!app) return;
    app.classList.add("has-site-page");
    return () => app.classList.remove("has-site-page");
  }, [app]);

  const box = state?.notice;
  return (
    <div
      ref={holder}
      className={`player-site${visible ? " is-shown" : ""}${over ? " is-over" : ""}`}
      onClick={onToggle}
    >
      {app && createPortal(<i ref={hole} className="player-site-hole" aria-hidden="true" />, app)}
      {box && visible && !over && (
        <div
          className="player-site-notice"
          style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` }}
          onPointerEnter={() => setNoticeUp(true)}
          onClick={(event) => event.stopPropagation()}
        />
      )}
      {problem && (
        <div className="player-error" role="alert" onClick={(event) => event.stopPropagation()}>
          <p>{problem}</p>
          <button className="btn player-error-retry" type="button" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
