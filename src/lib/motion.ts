/* Shared movement helpers. Everything here does nothing when the person asks
   for less motion, or where the Web Animations API is missing. */

const SPRING_POINTS =
  "linear(0, .04, .137, .263, .398, .529, .647, .749, .832, .898, .947, .982, 1.006, 1.021, 1.029, 1.031, 1.028, 1.02, 1.012, 1.006, 1.002, 1)";

/** Slows into place, like an iOS sheet. */
export const EASE = "cubic-bezier(.32, .72, 0, 1)";

export function prefersReducedMotion(): boolean {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function canMove(): boolean {
  return typeof Element !== "undefined" && typeof Element.prototype.animate === "function" && !prefersReducedMotion();
}

let springEasing: string | undefined;
/** The --spring token as an easing, with a plain curve for older WebViews. */
export function spring(): string {
  springEasing ??= typeof CSS !== "undefined" && CSS.supports?.("transition-timing-function", SPRING_POINTS)
    ? SPRING_POINTS
    : "cubic-bezier(.3, 1.28, .48, 1)";
  return springEasing;
}

/* ---------- Leaving ---------- */

export type ExitKind = "fade" | "menu" | "dialog" | "sink" | "sheet" | "context";

const EXIT_MS = 170;
const EXIT_FRAMES: Record<Exclude<ExitKind, "context">, Keyframe> = {
  fade: { opacity: 0 },
  menu: { opacity: 0, transform: "scale(.96)" },
  dialog: { opacity: 0 },
  sink: { opacity: 0, translate: "0 18px" },
  sheet: { translate: "0 100%" },
};

function leave(node: Element, frame: Keyframe, pseudoElement?: string): Animation {
  return node.animate([{}, frame], { duration: EXIT_MS, easing: "ease-in", fill: "forwards", pseudoElement });
}

/**
 * Lets an element that React has just removed fade away instead of vanishing.
 * The app's own state changes at once; only an inert picture of the element
 * stays for a moment.
 */
function leaveGhost(node: HTMLElement, kind: ExitKind) {
  if (!canMove()) return;
  const parent = node.parentNode;
  const scrollTop = node.scrollTop;
  queueMicrotask(() => {
    // Still there: the ref changed or development mode re-ran it.
    if (node.isConnected || !parent?.isConnected) return;
    const ghost = node.cloneNode(true) as HTMLElement;
    for (const element of [ghost, ...Array.from(ghost.querySelectorAll("[id]"))]) element.removeAttribute("id");
    ghost.classList.add("is-ghost");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    parent.appendChild(ghost);
    ghost.scrollTop = scrollTop;
    if (kind === "context") {
      // The layer's blur is on ::before; fading the layer itself would drop it at once.
      leave(ghost, EXIT_FRAMES.fade, "::before");
      if (ghost.firstElementChild) leave(ghost.firstElementChild, EXIT_FRAMES.menu);
    } else {
      leave(ghost, EXIT_FRAMES[kind]);
      if (kind === "dialog" && ghost.firstElementChild) leave(ghost.firstElementChild, { transform: "scale(.96)" });
    }
    // A timer, so the picture goes even if the animation never finishes.
    window.setTimeout(() => ghost.remove(), EXIT_MS);
  });
}

const exitRef = (kind: ExitKind) => (node: HTMLElement | null) => {
  if (!node) return;
  return () => leaveGhost(node, kind);
};

/** Ref callbacks: give one to an element and it animates out when it unmounts. */
export const exits: Record<ExitKind, (node: HTMLElement | null) => (() => void) | undefined> = {
  fade: exitRef("fade"),
  menu: exitRef("menu"),
  dialog: exitRef("dialog"),
  sink: exitRef("sink"),
  sheet: exitRef("sheet"),
  context: exitRef("context"),
};

/* ---------- Pages ---------- */

export type PageMove = "forward" | "back" | "tab";

const PAGE_MS = 340;
const PAGE_START: Record<PageMove, string> = {
  forward: "28px 0",
  back: "-28px 0",
  tab: "0 12px",
};

/**
 * Brings a new page in from the side it was opened towards. The page moves,
 * not <main>: <main> can be the scrolling element, with its scroll bar.
 * Returns a function that stops waiting for a page that is still loading.
 */
export function enterPage(main: HTMLElement, move: PageMove): () => void {
  if (!canMove()) return () => undefined;
  const run = () => {
    let moved = false;
    for (const page of Array.from(main.children)) {
      if (page.classList.contains("screen-loading") || (page as HTMLElement).style.display === "none") continue;
      moved = true;
      page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: PAGE_MS * 0.4, easing: "ease-out" });
      page.animate([{ translate: PAGE_START[move] }, { translate: "0 0" }], { duration: PAGE_MS, easing: EASE });
    }
    return moved;
  };
  if (run()) return () => undefined;
  const observer = new MutationObserver(() => { if (run()) observer.disconnect(); });
  observer.observe(main, { childList: true });
  return () => observer.disconnect();
}

/* ---------- Page scrolling ---------- */

/** The element that scrolls the page: <main> in the Windows app, the document elsewhere. */
export function pageScroller(): Element | null {
  const main = document.getElementById("main-content");
  if (main && /auto|scroll/.test(getComputedStyle(main).overflowY)) return main;
  return document.scrollingElement;
}

export function scrollPageToTop(smooth = false) {
  const scroller = pageScroller();
  if (!scroller) return;
  if (smooth && canMove()) scroller.scrollTo({ top: 0, behavior: "smooth" });
  else scroller.scrollTop = 0;
}

const RESTORE_LIMIT_MS = 4000;
const INTERRUPTIONS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Returns the page to where it was. Pages load their content after they open,
 * so this follows the page as it grows, until it arrives, the person scrolls,
 * or the time is up. Returns a function that stops it.
 */
export function restorePageScroll(top: number): () => void {
  scrollPageToTop();
  if (top <= 0) return () => undefined;
  const started = Date.now();
  let timer = 0;
  const stop = () => {
    window.clearTimeout(timer);
    for (const name of INTERRUPTIONS) window.removeEventListener(name, stop, true);
  };
  const step = () => {
    const scroller = pageScroller();
    if (scroller && scroller.scrollHeight - scroller.clientHeight >= top) {
      scroller.scrollTop = top;
      stop();
    } else if (Date.now() - started > RESTORE_LIMIT_MS) {
      if (scroller) scroller.scrollTop = top;
      stop();
    } else {
      timer = window.setTimeout(step, 40);
    }
  };
  for (const name of INTERRUPTIONS) window.addEventListener(name, stop, { capture: true, passive: true });
  step();
  return stop;
}

/* ---------- Selected item ---------- */

/** Slides the selected item's highlight (its ::before) over from the item selected before. */
export function slideHighlight(from: Element | null, to: Element | null) {
  if (!from?.isConnected || !to || from === to || !canMove()) return;
  const before = from.getBoundingClientRect();
  const after = to.getBoundingClientRect();
  if (!before.height || !after.height) return;
  to.animate(
    [
      { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` },
      { transform: "none" },
    ],
    { duration: 420, easing: spring(), pseudoElement: "::before" },
  );
}
