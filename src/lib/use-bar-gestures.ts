import { useRef, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { prefersReducedMotion } from "./motion.ts";

type Drag = { bar: HTMLElement; top: number; pulling: boolean; id: number; x: number; y: number; axis: "x" | "y" | null; lastX: number; lastY: number; at: number; vx: number; vy: number };

/** How far a finger moves before it counts as a drag and not a tap. */
const START_PX = 8;
/** A quick flick counts from this speed (pixels per millisecond). */
const FLICK = 0.45;
const EASE = "cubic-bezier(.32, .72, 0, 1)";

/**
 * The phone mini player's gestures: the bar follows the finger, leaves the
 * screen when swiped to either side, and swiped up it pulls `sheet` with it.
 * A mouse can do it too, but only in the phone layout.
 */
export type PulledSheet = {
  /** Takes the sheet, its top edge at `y`. */
  grab: (y: number) => void;
  move: (y: number) => void;
  /** Lets go of it, to open or to go back down. */
  settle: (open: boolean) => void;
};

export function useBarGestures({ onDismiss, sheet }: { onDismiss: () => void; sheet: PulledSheet }) {
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);

  /** Animates from where the finger left the bar, or ends at once without motion. */
  const glide = (bar: HTMLElement, to: Keyframe, ms: number, done: () => void) => {
    const from = { transform: bar.style.transform || "none", opacity: bar.style.opacity || "1" };
    if (!bar.animate || prefersReducedMotion()) {
      done();
      return;
    }
    const animation = bar.animate([from, to], { duration: ms, easing: EASE, fill: "forwards" });
    // A timer, because a page in the background never finishes its animations.
    window.setTimeout(() => { done(); animation.cancel(); }, ms);
  };
  const settle = (bar: HTMLElement) => glide(bar, { transform: "none", opacity: "1" }, 320, () => {
    if (drag.current) return;
    bar.style.transform = "";
    bar.style.opacity = "";
  });

  function move(event: PointerEvent) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const { bar } = current;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < START_PX) return;
      current.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      dragged.current = true;
      // Caught while still gliding back: the finger takes over.
      bar.getAnimations?.().forEach((animation) => animation.cancel());
    }
    const ms = Math.max(1, event.timeStamp - current.at);
    current.vx = (event.clientX - current.lastX) / ms;
    current.vy = (event.clientY - current.lastY) / ms;
    current.lastX = event.clientX;
    current.lastY = event.clientY;
    current.at = event.timeStamp;
    if (current.axis === "x") {
      bar.style.transform = `translateX(${dx}px)`;
      bar.style.opacity = String(1 - Math.min(0.7, Math.abs(dx) / Math.max(1, bar.offsetWidth)));
    } else {
      if (dy < 0 && !current.pulling) {
        current.pulling = true;
        sheet.grab(current.top);
      }
      if (current.pulling) sheet.move(current.top + Math.min(0, dy));
      // The bar rises with the sheet's edge and fades into it. Down leads
      // nowhere, so it pulls back harder.
      bar.style.transform = `translateY(${dy < 0 ? dy : dy * 0.15}px)`;
      bar.style.opacity = String(1 - Math.min(1, Math.max(0, -dy) / 60));
    }
  }

  function release(event: PointerEvent): boolean {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return false;
    drag.current = null;
    if (!current.axis) return true;
    const { bar } = current;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    // A finger that stopped before lifting isn't flicking any more.
    const flicking = event.timeStamp - current.at < 80;
    if (current.axis === "x") {
      const flicked = flicking && Math.abs(current.vx) > FLICK && Math.sign(current.vx) === Math.sign(dx);
      if (Math.abs(dx) > bar.offsetWidth * 0.3 || flicked) {
        glide(bar, { transform: `translateX(${Math.sign(dx) * (bar.offsetWidth + 24)}px)`, opacity: "0" }, 220, onDismiss);
        return true;
      }
    } else if (current.pulling) {
      const falling = flicking && current.vy > FLICK;
      const open = !falling && (dy < -70 || (flicking && current.vy < -FLICK));
      sheet.settle(open);
      if (open) return true;
    }
    settle(bar);
    return true;
  }

  function cancel(event: PointerEvent): boolean {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return false;
    drag.current = null;
    if (current.pulling) sheet.settle(false);
    if (current.axis) settle(current.bar);
    return true;
  }

  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      const target = event.target as HTMLElement;
      dragged.current = false;
      if (drag.current || event.button !== 0 || target.closest("[role='slider'], input")) return;
      if (event.pointerType === "mouse" && !target.closest("[data-shell='phone']")) return;
      drag.current = {
        bar: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top, pulling: false, id: event.pointerId, x: event.clientX, y: event.clientY, axis: null,
        lastX: event.clientX, lastY: event.clientY, at: event.timeStamp, vx: 0, vy: 0,
      };
      // On the window, because a quick flick leaves the short bar between two moves.
      const stop = new AbortController();
      const until = { signal: stop.signal };
      window.addEventListener("pointermove", move, until);
      window.addEventListener("pointerup", (up) => { if (release(up)) stop.abort(); }, until);
      window.addEventListener("pointercancel", (lost) => { if (cancel(lost)) stop.abort(); }, until);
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
