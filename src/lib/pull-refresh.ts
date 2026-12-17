import mark from "../assets/refresh-mark.svg?raw";
import { pageScroller } from "./motion.ts";

/** Finger or mouse travel, in pixels, that completes the mark. */
export const PULL_DISTANCE = 170;
/** Wheel travel that does the same: about six notches of a mouse wheel. */
export const WHEEL_DISTANCE = 600;
/** A wheel has no release, so a pause this long lets go. */
export const WHEEL_RELEASE_MS = 220;
/** Travel before a press becomes a pull. */
const SLOP = 8;
/** How far down the page is once the mark is complete, and where it waits while it loads. */
const REST = 96;
/** The mark's size, and its distance from the page below it. */
const MARK = 44;
const MARK_GAP = 22;
/** Long enough to see that something happened when the answer is instant. */
const MIN_LOADING_MS = 900;
const SETTLE_MS = 420;

type Options = {
  /** False on pages with nothing to load again. */
  canPull: () => boolean;
  /** Loads the page again; the mark keeps moving until it settles. */
  refresh: () => Promise<unknown>;
};

/** How far down the page is. Past the end it follows less and less, like a stretched list. */
export function pageOffset(progress: number): number {
  return progress <= 1 ? progress * REST : REST + 60 * (1 - 1 / progress);
}

/** Things that use the same movement for themselves. */
const BUSY = "input, textarea, select, [contenteditable='true'], [draggable='true'], [role='slider'], [role='dialog'], [role='menu']";

/** The empty space under a page that is shorter than the window. */
const EMPTY_SPACE = "html, body, #root, .app, .app-shell, .app-main";

function atTop(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest(BUSY)) return false;
  if (!target.closest("#main-content") && !target.matches(EMPTY_SPACE)) return false;
  const page = pageScroller();
  if (!page || page.scrollTop > 0) return false;
  // A list inside the page that is scrolled down goes back to its own top first.
  for (let node: Element | null = target; node && node !== page; node = node.parentElement) {
    if (node.scrollTop > 0) return false;
  }
  return true;
}

/** Text a mouse would select by dragging over it. */
function isSelectableText(target: Element): boolean {
  return getComputedStyle(target).userSelect !== "none"
    && Boolean(target.closest("p, h1, h2, h3, li, dd, dt"))
    && Array.from(target.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
}

/**
 * Pulling a page down from its top loads it again: with a finger, by dragging
 * with the mouse, or by scrolling up with a wheel or trackpad. The page itself
 * moves down, and the KU mark above it draws itself along with the pull.
 * Returns a function that removes it all.
 */
export function startPullRefresh({ canPull, refresh }: Options): () => void {
  const stop = new AbortController();
  let main: HTMLElement | null = null;
  let icon: HTMLElement | null = null;
  let progress = 0;
  let loading = false;
  let removeTimer = 0;

  const paint = (next: number) => {
    progress = Math.max(0, next);
    main?.style.setProperty("--pull-y", `${pageOffset(progress)}px`);
    icon?.style.setProperty("--pull", String(Math.min(1, progress)));
    icon?.classList.toggle("is-armed", progress >= 1);
  };

  const clear = () => {
    window.clearTimeout(removeTimer);
    icon?.remove();
    main?.classList.remove("is-pulled", "is-settling", "is-stepped");
    main?.style.removeProperty("--pull-y");
    icon = null;
    main = null;
    progress = 0;
  };

  const show = (stepped = false) => {
    // One that is still on its way back is dropped, so each pull starts clean.
    clear();
    main = document.getElementById("main-content");
    if (!main) return;
    const page = Array.from(main.children).find((child) => child.getBoundingClientRect().height > 0);
    const top = page ? page.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop : 0;
    icon = document.createElement("div");
    icon.className = "pull-refresh";
    icon.setAttribute("role", "status");
    icon.innerHTML = mark;
    icon.firstElementChild?.setAttribute("aria-hidden", "true");
    icon.style.top = `${top - MARK - MARK_GAP}px`;
    // Inside <main>, so it moves with the page and scrolls away with it.
    main.append(icon);
    main.classList.add("is-pulled");
    main.classList.toggle("is-stepped", stepped);
    paint(0);
    // Read once, so that the first notch has a start to move from.
    if (stepped) icon.getBoundingClientRect();
  };

  const hide = (done = false) => {
    if (!icon) return;
    main?.classList.add("is-settling");
    main?.style.setProperty("--pull-y", "0px");
    if (done) icon.classList.add("is-done");
    else {
      // Given up: the mark undraws itself on the way back.
      icon.classList.remove("is-armed");
      icon.style.setProperty("--pull", "0");
    }
    progress = 0;
    window.clearTimeout(removeTimer);
    removeTimer = window.setTimeout(clear, SETTLE_MS);
  };

  const release = () => {
    if (loading || !icon) return;
    if (progress < 1) return hide();
    loading = true;
    main?.classList.add("is-settling");
    icon.classList.add("is-loading");
    icon.append(Object.assign(document.createElement("span"), { className: "sr-only", textContent: "Refreshing" }));
    paint(1);
    const shown = new Promise((done) => window.setTimeout(done, MIN_LOADING_MS));
    void Promise.allSettled([refresh(), shown]).then(() => {
      loading = false;
      hide(true);
    });
  };

  const cancel = () => { if (!loading) hide(); };
  const ready = (target: EventTarget | null) => !loading && canPull() && atTop(target);

  /* ---------- Finger ---------- */

  let touch: { x: number; y: number; pulling: boolean } | null = null;
  document.addEventListener("touchstart", (event) => {
    if (touch?.pulling) cancel();
    const point = event.touches[0];
    touch = event.touches.length === 1 && ready(event.target)
      ? { x: point.clientX, y: point.clientY, pulling: false }
      : null;
  }, { passive: true, signal: stop.signal });
  // Not passive: once it is a pull, the WebView must not scroll as well.
  document.addEventListener("touchmove", (event) => {
    if (!touch) return;
    const dx = event.touches[0].clientX - touch.x;
    const dy = event.touches[0].clientY - touch.y;
    if (!touch.pulling) {
      if (Math.abs(dx) > Math.abs(dy) || dy < 0) { touch = null; return; }
      if (dy === 0) return;
      // Claimed from the first downward move; later ones could not be stopped.
      if (event.cancelable) event.preventDefault();
      if (dy < SLOP) return;
      touch.pulling = true;
      show();
    }
    if (event.cancelable) event.preventDefault();
    paint((dy - SLOP) / PULL_DISTANCE);
  }, { passive: false, signal: stop.signal });
  const touchDone = (event: TouchEvent) => {
    const pulling = touch?.pulling;
    touch = null;
    if (!pulling) return;
    if (event.type === "touchend") release();
    else cancel();
  };
  document.addEventListener("touchend", touchDone, { signal: stop.signal });
  document.addEventListener("touchcancel", touchDone, { signal: stop.signal });

  /* ---------- Mouse ---------- */

  let mouse: { id: number; x: number; y: number; pulling: boolean } | null = null;
  let swallowClick = false;
  const mouseDone = (released: boolean) => {
    const pulling = mouse?.pulling;
    mouse = null;
    if (!pulling) return;
    document.documentElement.classList.remove("is-pulling-page");
    // Letting go over a card must not open it. The click comes right after.
    swallowClick = true;
    window.setTimeout(() => { swallowClick = false; }, 0);
    if (released) release();
    else cancel();
  };
  document.addEventListener("pointerdown", (event) => {
    mouse = event.pointerType === "mouse" && event.button === 0 && ready(event.target) && !isSelectableText(event.target as Element)
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, pulling: false }
      : null;
  }, { signal: stop.signal });
  // Capture, so a shelf that can be dragged sideways does not move as well.
  document.addEventListener("pointermove", (event) => {
    if (!mouse || event.pointerId !== mouse.id) return;
    const dx = event.clientX - mouse.x;
    const dy = event.clientY - mouse.y;
    if (!mouse.pulling) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP - 2) return;
      if (dy <= Math.abs(dx)) { mouse = null; return; }
      mouse.pulling = true;
      document.documentElement.classList.add("is-pulling-page");
      show();
    }
    event.stopPropagation();
    event.preventDefault();
    paint((dy - SLOP) / PULL_DISTANCE);
  }, { capture: true, signal: stop.signal });
  document.addEventListener("pointerup", () => mouseDone(true), { signal: stop.signal });
  document.addEventListener("pointercancel", () => mouseDone(false), { signal: stop.signal });
  window.addEventListener("blur", () => mouseDone(false), { signal: stop.signal });
  // The browser's own dragging of posters would end the pull.
  document.addEventListener("dragstart", (event) => { if (mouse) event.preventDefault(); }, { signal: stop.signal });
  document.addEventListener("click", (event) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal: stop.signal });

  /* ---------- Wheel and trackpad ---------- */

  let wheel = { travel: 0, allowed: false, pulling: false, timer: 0 };
  document.addEventListener("wheel", (event) => {
    if (event.ctrlKey || mouse?.pulling || touch?.pulling) return;
    // Only a movement that starts at the top counts, so scrolling a long page
    // back up, and the glide after it, never refreshes by accident.
    if (!wheel.timer) wheel = { travel: 0, allowed: ready(event.target), pulling: false, timer: 0 };
    window.clearTimeout(wheel.timer);
    wheel.timer = window.setTimeout(() => {
      const { pulling } = wheel;
      wheel = { travel: 0, allowed: false, pulling: false, timer: 0 };
      if (pulling) release();
    }, WHEEL_RELEASE_MS);
    if (!wheel.allowed || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? window.innerHeight : 1);
    wheel.travel = Math.min(WHEEL_DISTANCE * 1.4, wheel.travel - pixels);
    if (wheel.travel <= 0) {
      // Scrolled down instead: the rest of this movement is ordinary scrolling.
      wheel.allowed = false;
      if (wheel.pulling) cancel();
      wheel.pulling = false;
      return;
    }
    if (!wheel.pulling) { wheel.pulling = true; show(true); }
    paint(wheel.travel / WHEEL_DISTANCE);
  }, { passive: true, signal: stop.signal });

  return () => {
    stop.abort();
    window.clearTimeout(wheel.timer);
    document.documentElement.classList.remove("is-pulling-page");
    clear();
  };
}
