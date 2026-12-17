/* Correcting a word as it is finished, and taking that back with Delete, as on the iPhone. */
import type { KeyboardLanguage } from "./keyboard-layouts";
import { correction, keepWord, wordBefore } from "./keyboard-suggestions";
import { fieldKind, insertText, replaceBefore, returnAction, textBefore, type TextField } from "./keyboard-typing";
import { readStored, writeStored } from "./keyboard-words";

const KEY = "kurogane-keyboard-correction";

export const correctsWords = () => readStored(KEY) !== "off";
export const setCorrectsWords = (on: boolean) => writeStored(KEY, on ? "on" : "off");

let last: { field: TextField; value: string; typed: string; written: string } | null = null;
/** The field as a suggestion left it, with the space it brought. */
let spaced: { field: TextField; value: string } | null = null;

/** What the word at the cursor would become. */
export function pendingCorrection(field: TextField, language: KeyboardLanguage): string | null {
  if (!correctsWords() || fieldKind(field) !== "text" || field.getAttribute("autocorrect") === "off") return null;
  const end = field.selectionStart;
  if (end === null || end !== field.selectionEnd || /^[\p{L}\p{M}]/u.test(field.value.slice(end))) return null;
  const before = textBefore(field);
  const typed = wordBefore(before);
  // "@name", "abc123" and "site.com" are not words.
  if (!typed || /[\p{N}@#/_.\\-]$/u.test(before.slice(0, -typed.length))) return null;
  return correction(typed, language, returnAction(field) === "search");
}

/** Types what ends a word, after correcting the word. */
export function finishWord(field: TextField, language: KeyboardLanguage, ending: string): void {
  const word = pendingCorrection(field, language);
  const typed = wordBefore(textBefore(field));
  if (word) replaceBefore(field, typed.length, word);
  insertText(field, ending);
  last = word ? { field, value: field.value, typed, written: word + ending } : null;
}

/** The first Delete after a correction brings back what was typed, and it stays. */
export function undoCorrection(field: TextField): boolean {
  const change = last;
  last = null;
  if (!change || change.field !== field || change.value !== field.value || !textBefore(field).endsWith(change.written)) return false;
  keepWord(change.typed);
  replaceBefore(field, change.written.length, change.typed);
  return true;
}

export function noteSuggestedSpace(field: TextField): void {
  spaced = { field, value: field.value };
}

/** Punctuation goes next to the word a suggestion wrote, not after its space. */
export function dropSuggestedSpace(field: TextField): void {
  if (spaced?.field === field && spaced.value === field.value && textBefore(field).endsWith(" ")) deleteSpace(field);
  spaced = null;
}

function deleteSpace(field: TextField): void {
  replaceBefore(field, 1, "");
}
