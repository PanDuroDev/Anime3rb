import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

type Drag = {
  pointerId: number;
  startX: number;
  lastX: number;
  /** Where a round thumb would sit: 0 (off) to travel (on). */
  start: number;
  travel: number;
  position: number;
  /** How much wider the held thumb is than the round one. */
  grow: number;
  /** Last movement direction: the stretch points this way. */
  direction: 1 | -1;
  moved: boolean;
};

/** Pixels the pointer must move before a press becomes a drag. */
const DRAG_THRESHOLD = 4;

/**
 * The visual part of an on/off switch, placed inside the `role="switch"`
 * button that owns the setting. A tap still reaches that button as a normal
 * click. A drag moves the thumb with the pointer (mouse or touch); on release
 * it settles on the nearer side and, if that changes the value, clicks the
 * owning button once, so each setting keeps a single code path.
 */
export function ToggleSwitch({ on }: { on: boolean }) {
  const trackRef = useRef<HTMLSpanElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<boolean | null>(null);
  // Pressed: the thumb stretches (like iOS) so a press or drag reads as held.
  const [pressed, setPressed] = useState(false);
  const [dragging, setDragging] = useState(false);

  const moveThumb = (position: number | null) => {
    const thumb = thumbRef.current;
    if (!thumb) return;
    thumb.style.transition = position === null ? "" : "none";
    thumb.style.transform = position === null ? "" : `translateX(${position}px)`;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const track = trackRef.current;
    if (!track) return;
    // Travel is measured on the first move, once the pressed thumb has stretched.
    dragRef.current = {
      pointerId: event.pointerId, startX: event.clientX, lastX: event.clientX,
      start: 0, travel: 0, position: 0, grow: 0, direction: on ? -1 : 1, moved: false,
    };
    try {
      track.setPointerCapture?.(event.pointerId);
    } catch {
      // An inactive pointer id cannot be captured; the drag still works inside the track.
    }
    setPressed(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
    if (!drag.moved) {
      const track = trackRef.current;
      const thumb = thumbRef.current;
      if (!track || !thumb) return;
      // The round thumb is as wide as it is tall; the held one is wider. Read
      // the target width, not a mid-transition one.
      const round = thumb.offsetHeight;
      const stretched = parseFloat(getComputedStyle(track).getPropertyValue("--toggle-thumb-pressed")) || round;
      drag.travel = Math.max(0, track.clientWidth - round - thumb.offsetLeft * 2);
      drag.grow = Math.max(0, stretched - round);
      drag.start = on ? drag.travel : 0;
      drag.moved = true;
      setDragging(true);
    }
    if (event.clientX !== drag.lastX) drag.direction = event.clientX > drag.lastX ? 1 : -1;
    drag.lastX = event.clientX;
    drag.position = Math.min(drag.travel, Math.max(0, drag.start + dx));
    // The extra width sits on the side the thumb is heading to.
    const left = drag.direction > 0
      ? Math.min(drag.position, drag.travel - drag.grow)
      : Math.max(0, drag.position - drag.grow);
    moveThumb(left);
    setPreview(drag.position > drag.travel / 2);
  };

  const finish = (event: ReactPointerEvent<HTMLSpanElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (trackRef.current?.hasPointerCapture?.(event.pointerId)) trackRef.current.releasePointerCapture(event.pointerId);
    moveThumb(null);
    setPreview(null);
    setPressed(false);
    setDragging(false);
    if (!drag.moved) return; // A tap: the button's own click handles it.

    // The browser follows a drag with a click on the button; swallow that one
    // so the drag's own outcome is the only change.
    const swallow = (click: MouseEvent) => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    const next = drag.position > drag.travel / 2;
    const owner = trackRef.current?.closest<HTMLElement>("[role='switch']");
    window.setTimeout(() => {
      window.removeEventListener("click", swallow, { capture: true });
      if (!cancelled && next !== on) owner?.click();
    }, 0);
  };

  return (
    <span
      ref={trackRef}
      className={`toggle-switch${(preview ?? on) ? " is-on" : ""}${pressed ? " is-pressed" : ""}${dragging ? " is-dragging" : ""}`}
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
    >
      <span ref={thumbRef} className="toggle-switch-thumb" />
    </span>
  );
}
