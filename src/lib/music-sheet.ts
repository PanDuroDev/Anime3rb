import { useRef, useSyncExternalStore, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { prefersReducedMotion } from "./motion.ts";
import { setExpanded } from "./music-player";

/**
 * Now Playing as a sheet on phones: it follows the finger up from the mini
 * player and back down, and settles open or closed when let go.
 */
export type SheetState = {
  /** A finger has it, or it is still settling: it is on screen either way. */
  held: boolean;
  /** Opened or moved by a drag, so the tap's opening animation must not play. */
  pulled: boolean;
  /** Dragged off the screen, so the closing animation must not play either. */
  gone: boolean;
};

const IDLE: SheetState = { held: false, pulled: false, gone: false };
const EASE = "cubic-bezier(.32, .72, 0, 1)";
const SETTLE_MS = 380;
/** A quick flick counts from this speed (pixels per millisecond). */
const FLICK = 0.45;

let state = IDLE;
let element: HTMLElement | null = null;
let offset = 0;
/** Pixels over which the sheet fades in above the bar it comes from. */
let fadeFrom = 0;
let settling: { animation: Animation | null; timer: number } | null = null;
const listeners = new Set<() => void>();

function update(next: SheetState) {
  state = next;
  listeners.forEach((listener) => listener());
}

const opacityAt = (y: number) => (fadeFrom ? Math.min(1, Math.max(0, (fadeFrom - y) / 110)) : 1);

function paint() {
  if (!element) return;
  element.style.transform = offset ? `translateY(${offset}px)` : "";
  const opacity = opacityAt(offset);
  element.style.opacity = opacity < 1 ? String(opacity) : "";
}

function stopSettling() {
  if (!settling) return;
  window.clearTimeout(settling.timer);
  // Where it is right now, before the animation lets go of it.
  if (element) offset = Math.max(0, element.getBoundingClientRect().top);
  settling.animation?.cancel();
  settling = null;
}

/** Takes the sheet at `y` pixels from the top; `fromBar` when it starts at the mini player. */
export function grabSheet(y: number, fromBar = false) {
  stopSettling();
  offset = y;
  fadeFrom = fromBar ? y : 0;
  update({ held: true, pulled: true, gone: false });
  paint();
}

export function moveSheet(y: number) {
  offset = Math.max(0, y);
  paint();
}

/** Lets go: the sheet glides to the top, or down off the screen. */
export function settleSheet(open: boolean) {
  const done = () => {
    settling = null;
    offset = 0;
    fadeFrom = 0;
    if (!open) setExpanded(false);
    update({ held: false, pulled: open, gone: !open });
    // Closed, it leaves the page: painting it at the top would flash it.
    if (open) paint();
  };
  // Its controls work at once, while it still glides.
  if (open) setExpanded(true);
  if (!element?.animate || prefersReducedMotion()) {
    done();
    return;
  }
  const to = open ? 0 : fadeFrom || window.innerHeight;
  const animation = element.animate(
    [
      { transform: `translateY(${offset}px)`, opacity: opacityAt(offset) },
      { transform: `translateY(${to}px)`, opacity: open || !fadeFrom ? 1 : 0 },
    ],
    { duration: SETTLE_MS, easing: EASE, fill: "forwards" },
  );
  // A timer, because a page in the background never finishes its animations.
  const timer = window.setTimeout(() => { done(); animation.cancel(); }, SETTLE_MS);
  settling = { animation, timer };
}

/** The sheet's element while it is on screen. */
export function attachSheet(node: HTMLElement | null) {
  element = node;
  paint();
}

/** Forgets how the last sheet was opened or closed, for the next one. */
export function resetSheet() {
  if (!state.held && (state.pulled || state.gone)) update(IDLE);
}

export function useMusicSheet(): SheetState {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => state);
}

const isPhoneLayout = () => Boolean(document.querySelector(".app[data-shell='phone']"));

/** Pulling Now Playing down by its header, cover or titles closes it. */
export function useSheetGestures() {
  const dragged = useRef(false);
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      dragged.current = false;
      const target = event.target as HTMLElement;
      if (event.button !== 0 || target.closest("[role='slider'], input, .now-playing-panel")) return;
      if (!isPhoneLayout()) return;
      const { pointerId: id, clientX: startX, clientY: startY } = event;
      let last = { y: startY, at: event.timeStamp };
      let speed = 0;
      let pulling = false;
      const stop = new AbortController();
      const until = { signal: stop.signal };
      window.addEventListener("pointermove", (move) => {
        if (move.pointerId !== id) return;
        const dy = move.clientY - startY;
        if (!pulling) {
          const dx = Math.abs(move.clientX - startX);
          if (Math.max(dx, Math.abs(dy)) < 8) return;
          if (dy <= dx) {
            stop.abort();
            return;
          }
          pulling = true;
          dragged.current = true;
          grabSheet(0);
        }
        speed = (move.clientY - last.y) / Math.max(1, move.timeStamp - last.at);
        last = { y: move.clientY, at: move.timeStamp };
        moveSheet(dy);
      }, until);
      const end = (up: PointerEvent, cancelled: boolean) => {
        if (up.pointerId !== id) return;
        stop.abort();
        if (!pulling) return;
        const flick = up.timeStamp - last.at < 80 ? speed : 0;
        const close = !cancelled && flick > -FLICK && (up.clientY - startY > 130 || (flick > FLICK && up.clientY - startY > 30));
        settleSheet(!close);
      };
      window.addEventListener("pointerup", (up) => end(up, false), until);
      window.addEventListener("pointercancel", (up) => end(up, true), until);
    },
    /** The end of a drag is not a tap on the button under the finger. */
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (!dragged.current) return;
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
