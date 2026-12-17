import { canMove, spring } from "./motion.ts";

/* One press for every button: it gives under the finger and springs back.
   The `scale` property is animated, not `transform`, so a button's own
   transforms (hover lifts, turned chevrons) are left alone. */

/** How far an edge moves in, in pixels: wide rows barely shrink, small icons clearly do. */
const PRESS_DEPTH = 5;
const MIN_SCALE = 0.92;
/** Touches wait this long, so a scroll that starts on a button does not press it. */
const TOUCH_DELAY_MS = 55;
const MOVE_LIMIT = 10;

const PRESSABLE = 'button, [role="button"], a.primary, a.ghost, summary';
/* Menu rows answer with their highlight. The rest press in their own way. */
const OWN_FEEDBACK = [
  '[role="menuitem"]', '[role="menuitemradio"]', '[role="option"]', ".toggle-switch", ".window-control",
  ".rail-card", ".card", ".profile-tile",
  ".phone-keyboard button",
  ".music-control", ".music-pill", ".music-chips button", ".music-row",
].join(",");

export function pressScale(width: number, height: number): number {
  return Math.max(MIN_SCALE, 1 - (PRESS_DEPTH * 2) / Math.max(width, height, 1));
}

function pressable(target: EventTarget | null): HTMLElement | null {
  const element = target instanceof Element ? target.closest<HTMLElement>(PRESSABLE) : null;
  if (!element || element.matches(OWN_FEEDBACK) || element.matches(":disabled, [aria-disabled='true']")) return null;
  return element;
}

export function startPressFeedback(): () => void {
  let held: { element: HTMLElement; x: number; y: number; timer: number; animation: Animation | null } | null = null;

  const pressIn = () => {
    if (!held || held.animation) return;
    const { element } = held;
    const box = element.getBoundingClientRect();
    // A button that covers the page (a backdrop) is not something to press in.
    if (!box.width || (box.width > window.innerWidth * 0.6 && box.height > window.innerHeight * 0.6)) return;
    held.animation = element.animate(
      { scale: String(pressScale(box.width, box.height)) },
      { duration: 110, easing: "ease-out", fill: "forwards" },
    );
  };

  const release = (tapped: boolean) => {
    if (!held) return;
    window.clearTimeout(held.timer);
    // A quick tap ends before its delay: show the press anyway.
    const quick = tapped && !held.animation;
    if (quick) pressIn();
    const { element, animation } = held;
    held = null;
    if (!animation) return;
    const box = element.getBoundingClientRect();
    const from = quick ? String(pressScale(box.width, box.height)) : getComputedStyle(element).scale;
    animation.cancel();
    element.animate([{ scale: from === "none" ? "1" : from }, { scale: "1" }], { duration: 480, easing: spring() });
  };

  const onDown = (event: PointerEvent) => {
    release(false);
    if (event.button !== 0 || !event.isPrimary || !canMove()) return;
    const element = pressable(event.target);
    if (!element) return;
    held = { element, x: event.clientX, y: event.clientY, timer: 0, animation: null };
    if (event.pointerType === "touch") held.timer = window.setTimeout(pressIn, TOUCH_DELAY_MS);
    else pressIn();
  };
  const onMove = (event: PointerEvent) => {
    if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > MOVE_LIMIT) release(false);
  };
  const onUp = () => release(true);
  const onCancel = () => release(false);

  // Saving to Favorites or the Watchlist: the icon pops once as it turns on.
  const onClick = (event: MouseEvent) => {
    const toggle = event.target instanceof Element ? event.target.closest("[aria-pressed]") : null;
    if (!toggle || toggle.getAttribute("aria-pressed") === "true" || !canMove()) return;
    window.setTimeout(() => {
      if (toggle.getAttribute("aria-pressed") !== "true") return;
      toggle.querySelector("svg")?.animate(
        [{ scale: ".6" }, { scale: "1.22", offset: 0.4 }, { scale: "1" }],
        { duration: 420, easing: "ease-out" },
      );
    }, 0);
  };

  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("pointermove", onMove, { capture: true, passive: true });
  document.addEventListener("pointerup", onUp, true);
  document.addEventListener("pointercancel", onCancel, true);
  document.addEventListener("click", onClick, true);
  return () => {
    release(false);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("pointermove", onMove, true);
    document.removeEventListener("pointerup", onUp, true);
    document.removeEventListener("pointercancel", onCancel, true);
    document.removeEventListener("click", onClick, true);
  };
}
