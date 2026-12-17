import { useEffect, type RefObject } from "react";
import { canMove, spring } from "./motion.ts";

/** Pointer travel, in pixels, before a press becomes a drag instead of a click. */
export const DRAG_THRESHOLD = 6;

/** How quickly a thrown shelf slows down, in milliseconds. */
const GLIDE_MS = 325;
/** The furthest a shelf can be pulled past its end, in pixels. */
const STRETCH_LIMIT = 56;
/** Only the last moments of a drag decide how fast the shelf is thrown. */
const VELOCITY_WINDOW_MS = 90;

/** Past the end, a shelf follows the pointer less and less. */
export function stretch(over: number): number {
  return Math.sign(over) * STRETCH_LIMIT * (1 - 1 / (Math.abs(over) / (STRETCH_LIMIT * 2) + 1));
}

/** Pixels per millisecond at the end of a drag; 0 when the pointer had stopped. */
export function throwVelocity(samples: Array<{ x: number; at: number }>, now: number): number {
  const recent = samples.filter((sample) => now - sample.at <= VELOCITY_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return last.at - first.at < 8 ? 0 : (last.x - first.x) / (last.at - first.at);
}

const gliding = new WeakMap<HTMLElement, { stop: () => void; target: number }>();

/** Where a shelf that snaps should come to rest near `target`. */
function snapTarget(box: HTMLElement, target: number): number {
  const style = getComputedStyle(box);
  if (!style.scrollSnapType || style.scrollSnapType === "none") return target;
  const rtl = style.direction === "rtl";
  const outer = box.getBoundingClientRect();
  const padding = parseFloat(rtl ? style.scrollPaddingRight : style.scrollPaddingLeft) || 0;
  let best = target;
  let distance = Infinity;
  for (const child of Array.from(box.children)) {
    const inner = child.getBoundingClientRect();
    const start = box.scrollLeft + (rtl ? inner.right - outer.right + padding : inner.left - outer.left - padding);
    if (Math.abs(start - target) < distance) {
      distance = Math.abs(start - target);
      best = start;
    }
    if (distance > inner.width) best = target;
  }
  return best;
}

/** Glides a shelf to `left`, slowing like a thrown list. A new press or wheel stops it. */
export function glideTo(box: HTMLElement, left: number) {
  gliding.get(box)?.stop();
  if (!canMove()) {
    box.scrollLeft = left;
    return;
  }
  const limit = box.scrollWidth - box.clientWidth;
  const rtl = getComputedStyle(box).direction === "rtl";
  const clamp = (value: number) => rtl ? Math.min(0, Math.max(-limit, value)) : Math.max(0, Math.min(limit, value));
  const start = box.scrollLeft;
  const target = clamp(snapTarget(box, clamp(left)));
  const began = performance.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    gliding.delete(box);
    box.classList.remove("is-gliding");
    box.removeEventListener("pointerdown", stop);
    box.removeEventListener("wheel", stop);
    box.removeEventListener("touchstart", stop);
  };
  const tick = (now: number) => {
    const rest = (target - start) * Math.exp(-Math.max(0, now - began) / GLIDE_MS);
    if (Math.abs(rest) < 0.5) {
      box.scrollLeft = target;
      stop();
      return;
    }
    box.scrollLeft = target - rest;
    frame = requestAnimationFrame(tick);
  };
  gliding.set(box, { stop, target });
  box.classList.add("is-gliding");
  box.addEventListener("pointerdown", stop);
  box.addEventListener("wheel", stop, { passive: true });
  box.addEventListener("touchstart", stop, { passive: true });
  frame = requestAnimationFrame(tick);
}

/** Moves a shelf by one step, for its arrow buttons. Steps add up when pressed quickly. */
export function glideBy(box: HTMLElement, distance: number) {
  if (canMove()) glideTo(box, (gliding.get(box)?.target ?? box.scrollLeft) + distance);
  else box.scrollBy({ left: distance, behavior: "auto" });
}

/**
 * Lets a mouse drag a horizontal shelf, like dragging a list in macOS: it
 * keeps gliding when thrown and gives a little past its ends.
 * Touch and pen keep their native scrolling. A click that ends a drag is
 * swallowed so releasing over a card does not open it.
 */
export function useDragScroll(ref: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const box = ref.current;
    if (!box || !enabled) return;

    let pointerId: number | null = null;
    let startX = 0;
    let startScroll = 0;
    let dragging = false;
    let suppressClick = false;
    let pulled = 0;
    let samples: Array<{ x: number; at: number }> = [];

    const settle = () => {
      if (!pulled) return;
      const from = pulled;
      pulled = 0;
      box.style.translate = "";
      if (canMove()) box.animate([{ translate: `${from}px 0` }, { translate: "0 0" }], { duration: 480, easing: spring() });
    };

    const end = (event?: Event) => {
      if (pointerId !== null && box.hasPointerCapture?.(pointerId)) box.releasePointerCapture(pointerId);
      pointerId = null;
      if (dragging) {
        dragging = false;
        const velocity = event?.type === "pointerup" ? throwVelocity(samples, event.timeStamp) : 0;
        const wasPulled = pulled !== 0;
        settle();
        // Start gliding before the drag's class goes, so snapping never jumps in between.
        if (!wasPulled && canMove()) glideTo(box, box.scrollLeft - velocity * GLIDE_MS);
        box.classList.remove("is-dragging");
        suppressClick = true;
        // The click, if any, fires right after pointerup; clear the flag after it.
        window.setTimeout(() => { suppressClick = false; }, 0);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if (box.scrollWidth <= box.clientWidth) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startScroll = box.scrollLeft;
      dragging = false;
      samples = [{ x: event.clientX, at: event.timeStamp }];
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      const delta = event.clientX - startX;
      samples.push({ x: event.clientX, at: event.timeStamp });
      if (samples.length > 12) samples.shift();
      if (!dragging) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return;
        dragging = true;
        box.classList.add("is-dragging");
        box.setPointerCapture?.(event.pointerId);
      }
      event.preventDefault();
      const wanted = startScroll - delta;
      box.scrollLeft = wanted;
      const over = box.scrollLeft - wanted;
      pulled = Math.abs(over) > 1 && canMove() ? stretch(over) : 0;
      box.style.translate = pulled ? `${pulled}px 0` : "";
    };

    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    };

    // Native image and link dragging would steal the gesture.
    const onDragStart = (event: DragEvent) => event.preventDefault();

    box.addEventListener("pointerdown", onPointerDown);
    box.addEventListener("pointermove", onPointerMove);
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
    box.addEventListener("lostpointercapture", end);
    box.addEventListener("click", onClick, true);
    box.addEventListener("dragstart", onDragStart);
    return () => {
      box.removeEventListener("pointerdown", onPointerDown);
      box.removeEventListener("pointermove", onPointerMove);
      box.removeEventListener("pointerup", end);
      box.removeEventListener("pointercancel", end);
      box.removeEventListener("lostpointercapture", end);
      box.removeEventListener("click", onClick, true);
      box.removeEventListener("dragstart", onDragStart);
      box.classList.remove("is-dragging");
      box.style.translate = "";
      gliding.get(box)?.stop();
    };
  }, [ref, enabled]);
}
