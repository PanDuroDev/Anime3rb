/*
 * Which field the app's own keyboard is open for. The keyboard replaces the
 * phone's: every text field that gets the focus is told not to open that one.
 * Fields inside embedded players belong to other sites and keep the phone's.
 */
import { pageScroller } from "./motion.ts";
import { allowPhoneKeyboard, refusePhoneKeyboard, textField, type TextField } from "./keyboard-typing";

/** How often an open keyboard checks that its field is still on the page. */
const CHECK_MS = 300;
/** Space kept between the field and the keyboard. */
const FIELD_GAP = 24;

let field: TextField | null = null;
let check = 0;
/** The field that was given the phone's keyboard, until it loses the focus. */
let phones: TextField | null = null;
const listeners = new Set<() => void>();

export const keyboardField = () => field;

export function subscribeKeyboardField(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const focusedField = () => textField(document.activeElement);

function setField(next: TextField | null): void {
  if (next === field) return;
  field = next;
  window.clearInterval(check);
  // A field that React removes while it has the focus does not always say so.
  if (next) check = window.setInterval(() => { if (focusedField() !== next) setField(focusedField()); }, CHECK_MS);
  listeners.forEach((listener) => listener());
}

/**
 * Opens the phone's own keyboard for this field, for languages this one does
 * not have. The next field, or this one the next time, has the app's again.
 */
export function openPhonesKeyboard(target: TextField): void {
  phones = target;
  setField(null);
  allowPhoneKeyboard(target);
  const bridge = window.Anime3rbAndroid;
  if (bridge?.showPhoneKeyboard) {
    bridge.showPhoneKeyboard();
    return;
  }
  // Elsewhere a fresh focus brings it.
  target.blur();
  phones = target;
  target.focus();
}

/** Closes the keyboard as Android's Back does. False when it was not open. */
export function closePhoneKeyboard(): boolean {
  if (!field) return false;
  const open = field;
  setField(null);
  open.blur();
  return true;
}

/** Follows the focus. Returns a function that stops. */
export function startPhoneKeyboard(): () => void {
  const stop = new AbortController();
  const on = { capture: true, signal: stop.signal };

  // Before the focus arrives, so the phone's keyboard never starts to open.
  document.addEventListener("pointerdown", (event) => {
    const pressed = textField(event.target);
    if (!pressed || pressed === phones) return;
    refusePhoneKeyboard(pressed);
    // Pressing the field again brings the keyboard back.
    if (pressed === document.activeElement) setField(pressed);
  }, on);
  document.addEventListener("focusin", (event) => {
    const focused = textField(event.target);
    if (focused && focused === phones) return;
    phones = null;
    if (focused) refusePhoneKeyboard(focused);
    setField(focused);
  }, on);
  document.addEventListener("focusout", () => {
    window.setTimeout(() => {
      if (focusedField() !== phones) phones = null;
      if (field && focusedField() !== field) setField(focusedField());
    }, 0);
  }, on);
  // Typing on a real keyboard needs none on the screen.
  document.addEventListener("keydown", (event) => {
    if (event.isTrusted && (event.key.length === 1 || /^(Backspace|Enter|Tab|Arrow)/.test(event.key))) setField(null);
  }, on);

  // The keyboard loads after the page, which can have focused a field by then.
  const waiting = focusedField();
  if (waiting) {
    refusePhoneKeyboard(waiting);
    setField(waiting);
  }

  return () => {
    stop.abort();
    setField(null);
  };
}

/**
 * A press that changes or closes the keyboard is still followed by its click,
 * which would land on whatever is there by then: another key, or the page.
 * Only the button that was pressed gets it.
 */
export function keepClickOnKeyboard(pressed: Element | null): void {
  const stop = new AbortController();
  const on = { capture: true, signal: stop.signal };
  document.addEventListener("click", (event) => {
    // Screen readers and scripts click without a press.
    if (event.detail === 0) return;
    if (pressed?.isConnected && event.target instanceof Node && pressed.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }, on);
  document.addEventListener("pointerdown", () => stop.abort(), on);
}

/** Scrolls the page so the field is above a keyboard of this height. */
export function showFieldAbove(target: TextField, height: number): void {
  const below = target.getBoundingClientRect().bottom + FIELD_GAP - (window.innerHeight - height);
  if (below > 0) pageScroller()?.scrollBy({ top: below, behavior: "smooth" });
}
