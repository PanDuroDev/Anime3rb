/*
 * Typing into the page's own fields for the phone keyboard. Edits go through
 * the browser's editing commands where they exist, so a field sees the same
 * events, undo history and length limit as with the phone's keyboard.
 */
import type { FieldKind, ReturnAction } from "./keyboard-layouts";

export type TextField = HTMLInputElement | HTMLTextAreaElement;

const TEXT_TYPES = new Set(["text", "search", "email", "password", "url", "tel", "number"]);

/** The text field an event is about, if it can be typed in. */
export function textField(target: EventTarget | null): TextField | null {
  if (target instanceof HTMLTextAreaElement) return target.readOnly || target.disabled ? null : target;
  if (!(target instanceof HTMLInputElement) || !TEXT_TYPES.has(target.type)) return null;
  return target.readOnly || target.disabled ? null : target;
}

/** The `inputmode` fields had before the phone's keyboard was turned off for them. */
const wantedModes = new WeakMap<TextField, string>();

/** Keeps the phone's own keyboard closed while this field is being typed in. */
export function refusePhoneKeyboard(field: TextField): void {
  if (field.getAttribute("inputmode") === "none") return;
  wantedModes.set(field, field.getAttribute("inputmode") ?? "");
  field.setAttribute("inputmode", "none");
  field.setAttribute("virtualkeyboardpolicy", "manual");
}

/** Gives the phone's keyboard back to a field. */
export function allowPhoneKeyboard(field: TextField): void {
  const mode = wantedModes.get(field);
  if (mode) field.setAttribute("inputmode", mode);
  else field.removeAttribute("inputmode");
  field.removeAttribute("virtualkeyboardpolicy");
}

/** A password or a code, also while its person is looking at what they typed. */
export const isPasswordField = (field: TextField) =>
  field.type === "password" || /password|one-time-code/.test(field.autocomplete);

export function fieldKind(field: TextField): FieldKind {
  const mode = wantedModes.get(field) ?? field.getAttribute("inputmode") ?? "";
  if (["numeric", "decimal", "tel"].includes(mode) || field.type === "tel" || field.type === "number") return "number";
  if (isPasswordField(field)) return "password";
  if (field.type === "email" || mode === "email") return "email";
  if (field.type === "url" || mode === "url") return "url";
  return "text";
}

function nextField(field: TextField): TextField | null {
  if (!field.form) return null;
  const fields = Array.from(field.form.elements).map(textField).filter((entry) => entry !== null);
  return fields[fields.indexOf(field) + 1] ?? null;
}

export function returnAction(field: TextField): ReturnAction {
  if (field instanceof HTMLTextAreaElement) return "return";
  if (field.type === "search" || field.enterKeyHint === "search") return "search";
  if (nextField(field)) return "next";
  return field.form ? "go" : "done";
}

/** Text before the cursor. E-mail fields do not say where it is, so the end is assumed. */
export function textBefore(field: TextField): string {
  return field.value.slice(0, field.selectionStart ?? field.value.length);
}

/** Whether the next letter is a capital: at the start of a sentence, in ordinary text. */
export function startsSentence(field: TextField): boolean {
  if (fieldKind(field) !== "text" || /^(off|none)$/.test(field.getAttribute("autocapitalize") ?? "")) return false;
  return /(^|[.!?؟]\s+|\n)$/.test(textBefore(field));
}

/** Marks the emoji search, which is typed in while the page's field keeps the focus. */
const OWN = "data-keyboard-own";

export function createOwnField(): HTMLInputElement {
  const field = document.createElement("input");
  field.setAttribute(OWN, "");
  field.setAttribute("autocapitalize", "none");
  field.setAttribute("autocorrect", "off");
  return field;
}
const isOwn = (field: TextField) => field.hasAttribute(OWN);

const canCommand = (field: TextField) => !isOwn(field) && typeof document.execCommand === "function";
const focusField = (field: TextField) => {
  if (!isOwn(field) && document.activeElement !== field) field.focus({ preventScroll: true });
};

/** Where the browser has no editing commands: the same change, with the event React listens for. */
function replace(field: TextField, from: number, to: number, text: string, inputType: string): void {
  const value = field.value.slice(0, from) + text + field.value.slice(to);
  if (text && field.maxLength >= 0 && value.length > field.maxLength) return;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
  if (field.selectionStart !== null) field.setSelectionRange(from + text.length, from + text.length);
  field.dispatchEvent(new InputEvent("input", { bubbles: true, data: text || null, inputType }));
}

const selection = (field: TextField): [number, number] => [
  field.selectionStart ?? field.value.length,
  field.selectionEnd ?? field.value.length,
];

export function insertText(field: TextField, text: string): void {
  // A one-line field has no room for line breaks from the clipboard.
  const clean = field instanceof HTMLTextAreaElement ? text : text.replace(/\s*[\r\n]+\s*/g, " ");
  if (!clean) return;
  focusField(field);
  if (canCommand(field)) document.execCommand("insertText", false, clean);
  else replace(field, ...selection(field), clean, "insertText");
}

/** Puts a text in place of what is just before the cursor. */
export function replaceBefore(field: TextField, length: number, text: string): void {
  const end = field.selectionStart;
  if (end === null) return;
  field.setSelectionRange(end - length, end);
  if (text) insertText(field, text);
  else deleteBack(field);
}

export function deleteBack(field: TextField, word = false): void {
  focusField(field);
  let [from, to] = selection(field);
  if (canCommand(field)) {
    if (word && from === to) window.getSelection()?.modify("extend", "backward", "word");
    document.execCommand("delete");
    return;
  }
  if (from === to) {
    const before = field.value.slice(0, from);
    const last = word ? /\S*\s*$/.exec(before)?.[0] : Array.from(before).pop();
    from -= last?.length ?? 0;
  }
  if (from !== to) replace(field, from, to, "", "deleteContentBackward");
}

/** Moves the cursor one letter towards the left or right of the screen. */
export function moveCursor(field: TextField, direction: "left" | "right"): void {
  if (isOwn(field)) {
    const place = Math.max(0, (field.selectionStart ?? 0) + (direction === "left" ? -1 : 1));
    field.setSelectionRange(place, place);
    field.dispatchEvent(new Event("input"));
    return;
  }
  window.getSelection()?.modify("move", direction, "character");
}

/** The return key: the field's own Enter, the next field, or the form's button. */
export function pressReturn(field: TextField): void {
  const action = returnAction(field);
  const enter = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
  const handled = !field.dispatchEvent(new KeyboardEvent("keydown", enter));
  field.dispatchEvent(new KeyboardEvent("keyup", enter));
  if (handled) return;
  if (action === "return") {
    if (canCommand(field)) document.execCommand("insertLineBreak");
    else replace(field, ...selection(field), "\n", "insertLineBreak");
    return;
  }
  if (action === "next") {
    nextField(field)?.focus();
    return;
  }
  if (!field.form) {
    field.blur();
    return;
  }
  // As with Enter: the form's first submit button, and nothing while it is disabled.
  const button = Array.from(field.form.elements)
    .find((element): element is HTMLButtonElement | HTMLInputElement =>
      (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) && element.type === "submit");
  if (button) button.click();
  else field.form.requestSubmit();
}
