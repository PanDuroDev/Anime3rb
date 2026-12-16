/*
 * The app's own tooltips, in place of the system's. Nothing to set up where
 * one is wanted: `title="…"` on any element is enough, and a button that is
 * only an icon shows its `aria-label`. While the pointer is on it the element
 * lends its title out, so the system's tooltip stays away.
 */

const DELAY_MS = 600;
/** Right after one tooltip, the next needs no wait, as along a toolbar. */
const WARM_MS = 400;
const GAP = 8;
const EDGE = 6;
/** A shortcut at the end of a title: "Mute (M)", "Next (Shift+N)". */
const SHORTCUT = /^(.+) \(((?:(?:Shift|Ctrl|Alt)\+)?(?:[A-Z]|Space|Esc))\)$/s;

type Target = { element: HTMLElement; text: string; titled: boolean; named: boolean; watch: MutationObserver };

let started = false;

/** What the element's tooltip says, if it has one. */
function iconLabel(element: HTMLElement): string {
  if (!element.matches("button[aria-label], a[aria-label]") || element.closest(".window-controls")) return "";
  return element.querySelector("svg") && !element.textContent?.trim() ? element.getAttribute("aria-label") ?? "" : "";
}

function find(from: EventTarget | null): HTMLElement | null {
  for (let at = from instanceof Element ? from : null; at; at = at.parentElement) {
    // A frame's title names it for screen readers; it isn't a hint.
    if (at instanceof HTMLIFrameElement) return null;
    if (at instanceof HTMLElement && (at.title.trim() || iconLabel(at))) return at;
  }
  return null;
}

export function startTooltips(): () => void {
  if (started) return () => undefined;
  started = true;
  const bubble = document.createElement("div");
  bubble.className = "tooltip";
  // The element's own name already says it to screen readers.
  bubble.setAttribute("aria-hidden", "true");
  const popover = typeof bubble.showPopover === "function";
  if (popover) bubble.popover = "manual";
  else bubble.hidden = true;

  let target: Target | null = null;
  let timer: number | undefined;
  let shown = false;
  let hiddenAt = -Infinity;

  const fill = (text: string) => {
    const [, label, keys] = SHORTCUT.exec(text) ?? [null, text, ""];
    const words = document.createElement("span");
    words.dir = "auto";
    words.textContent = label;
    bubble.replaceChildren(words);
    for (const key of keys ? keys.split("+") : []) {
      const cap = document.createElement("kbd");
      cap.textContent = key;
      bubble.append(cap);
    }
  };

  const place = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = bubble;
    const below = box.bottom + GAP + height + EDGE <= window.innerHeight;
    const top = below ? box.bottom + GAP : Math.max(EDGE, box.top - GAP - height);
    const centre = box.left + box.width / 2;
    const left = Math.max(EDGE, Math.min(centre - width / 2, window.innerWidth - width - EDGE));
    bubble.style.top = `${Math.round(top)}px`;
    bubble.style.left = `${Math.round(left)}px`;
    bubble.style.transformOrigin = `${Math.round(centre - left)}px ${below ? "0%" : "100%"}`;
  };

  const show = () => {
    if (!target?.element.isConnected || !target.text) return;
    if (!bubble.isConnected) document.body.append(bubble);
    fill(target.text);
    if (popover) bubble.showPopover();
    else bubble.hidden = false;
    shown = true;
    place(target.element);
  };

  const hide = () => {
    window.clearTimeout(timer);
    if (!shown) return;
    shown = false;
    hiddenAt = performance.now();
    if (!popover) bubble.hidden = true;
    else if (bubble.matches(":popover-open")) bubble.hidePopover();
  };

  /** Hides, and gives the element its title back. */
  const leave = () => {
    hide();
    if (!target) return;
    const { element, text, titled, named, watch } = target;
    watch.disconnect();
    if (titled && !element.hasAttribute("title")) element.setAttribute("title", text);
    if (named) element.removeAttribute("aria-label");
    target = null;
  };

  const enter = (element: HTMLElement) => {
    if (target?.element === element) return;
    leave();
    const titled = Boolean(element.title.trim());
    const text = titled ? element.title : iconLabel(element);
    // Named only by its title: keep the name while the title is away.
    const named = titled && !element.hasAttribute("aria-label") && !element.textContent?.trim();
    const watch = new MutationObserver(() => {
      if (!target) return;
      const next = target.titled ? element.getAttribute("title") : iconLabel(element);
      if (!next) return;
      // The label changed under the pointer, e.g. Play to Pause.
      target.text = next;
      if (target.titled) element.removeAttribute("title");
      if (named) element.setAttribute("aria-label", next);
      if (shown) {
        fill(next);
        place(element);
      }
    });
    target = { element, text, titled, named, watch };
    if (titled) element.removeAttribute("title");
    if (named) element.setAttribute("aria-label", text);
    watch.observe(element, { attributes: true, attributeFilter: titled ? ["title"] : ["aria-label"] });
    timer = window.setTimeout(show, performance.now() - hiddenAt < WARM_MS ? 0 : DELAY_MS);
  };

  const onOver = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const element = find(event.target);
    // Still on the same one: its title is lent out, so the search passes it by.
    if (target?.element.contains(event.target as Node) && (!element || element.contains(target.element))) return;
    if (element) enter(element);
    else leave();
  };
  const onOut = (event: PointerEvent) => { if (!event.relatedTarget) leave(); };
  const onFocus = (event: FocusEvent) => {
    const element = find(event.target);
    if (element && element === event.target && element.matches(":focus-visible")) enter(element);
  };
  const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };

  const listeners: [string, EventListener][] = [
    ["pointerover", onOver as EventListener],
    ["pointerout", onOut as EventListener],
    ["pointerdown", hide],
    ["focusin", onFocus as EventListener],
    ["focusout", leave],
    ["keydown", onKey as EventListener],
    ["scroll", hide],
  ];
  for (const [name, listener] of listeners) document.addEventListener(name, listener, { capture: true, passive: true });
  window.addEventListener("blur", leave);
  return () => {
    leave();
    for (const [name, listener] of listeners) document.removeEventListener(name, listener, { capture: true });
    window.removeEventListener("blur", leave);
    bubble.remove();
    started = false;
  };
}
