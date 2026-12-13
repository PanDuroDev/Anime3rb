import { useEffect, type RefObject } from "react";

/** Pointer travel, in pixels, before a press becomes a drag instead of a click. */
export const DRAG_THRESHOLD = 6;

/**
 * Lets a mouse drag a horizontal shelf, like dragging a list in macOS.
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

    const end = () => {
      if (pointerId !== null && box.hasPointerCapture?.(pointerId)) box.releasePointerCapture(pointerId);
      pointerId = null;
      if (dragging) {
        dragging = false;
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
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      const delta = event.clientX - startX;
      if (!dragging) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return;
        dragging = true;
        box.classList.add("is-dragging");
        box.setPointerCapture?.(event.pointerId);
      }
      event.preventDefault();
      box.scrollLeft = startScroll - delta;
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
    };
  }, [ref, enabled]);
}
