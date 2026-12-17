/*
 * The clipboard of the phone keyboard: what the phone holds now, and what was
 * copied or pasted since the app was opened. The list is kept in memory only,
 * because copied text can be private. Texts the person pins are saved with
 * their profile.
 *
 * Android gives apps only the last thing copied. What the phone's own keyboard
 * has listed or pinned belongs to that keyboard, and cannot be read.
 *
 * Android's WebView may not read the clipboard, so MainActivity.kt does it.
 * Pages inside embedded players can reach that bridge too; the text is handed
 * to this page only, and only while `wanted` says it asked.
 */
import { ACCOUNT_CHANGE_EVENT, getAccountStorage, PINNED_CLIPS_KEY } from "./accounts";
import { isPasswordField, textField } from "./keyboard-typing";
import { readStored, writeStored } from "./keyboard-words";

export type Clip = {
  text: string;
  /** Marked as private by the app it was copied in, such as a password manager. */
  secret: boolean;
};

const LIMIT = 20;
/** As in MainActivity.kt, so that a text is the same from either side. */
const LENGTH = 5000;
/** When the deleted text that the phone still holds was copied. Never the text. */
const DELETED_KEY = "kurogane-keyboard-deleted";
const ANSWER_MS = 1500;

let clips: readonly Clip[] = [];
const listeners = new Set<() => void>();
/** Deleted texts, and when. The phone goes on holding the last one, so it must not come back. */
const deleted = new Map<string, number>();
/** A text from the phone, and when it was copied; 0 where Android does not say. */
type PhoneClip = Clip & { copied: number };
let waiting: ((clip: PhoneClip | null) => void) | null = null;

export const getClips = () => clips;

export function subscribeClips(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const changed = () => listeners.forEach((listener) => listener());

function setClips(next: readonly Clip[]): void {
  clips = next;
  changed();
}

/** Puts a text first in the list. Private ones replace each other, so only the last is held. */
export function rememberClip({ text: whole, secret }: Clip): void {
  const text = whole.slice(0, LENGTH);
  if (!text.trim()) return;
  deleted.delete(text);
  if (clips[0]?.text === text || pins.includes(text)) return;
  setClips([{ text, secret }, ...clips.filter((entry) => entry.text !== text && !(secret && entry.secret))].slice(0, LIMIT));
}

function remove(texts: readonly string[]): void {
  texts.forEach((text) => deleted.set(text, Date.now()));
  setClips(clips.filter((entry) => !texts.includes(entry.text)));
  // Notes which of them the phone holds, for the next time the app is opened.
  if (window.Anime3rbAndroid?.readClipboard) void readPhone();
}

export const deleteClip = (text: string): void => remove([text]);

/** Empties the list. Pinned texts stay. */
export const clearClips = (): void => remove(clips.map((entry) => entry.text));

/* ---------- Pinned ---------- */

let pins: readonly string[] = [];
export const getPins = () => pins;

export const cleanPins = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

export function readPins(accountId?: string): string[] {
  try {
    return cleanPins(JSON.parse(getAccountStorage(accountId).getItem(PINNED_CLIPS_KEY) ?? "[]"));
  } catch {
    // Damaged or blocked: nothing is pinned.
    return [];
  }
}

function loadPins(): void {
  pins = readPins();
  changed();
}

/** False when it could not be saved; a pin that would be gone tomorrow is not shown as one. */
function savePins(next: readonly string[]): boolean {
  try {
    getAccountStorage().setItem(PINNED_CLIPS_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  pins = next;
  return true;
}

export function pinClip(text: string): void {
  if (pins.includes(text) || !savePins([text, ...pins])) return;
  setClips(clips.filter((entry) => entry.text !== text));
}

/** Back among the others. */
export function unpinClip(text: string): void {
  if (savePins(pins.filter((entry) => entry !== text))) rememberClip({ text, secret: false });
}

export function deletePin(text: string): void {
  if (savePins(pins.filter((entry) => entry !== text))) remove([text]);
}

/* ---------- The phone's ---------- */

function askAndroid(read: () => void): Promise<PhoneClip | null> {
  return new Promise((resolve) => {
    const finish = (clip: PhoneClip | null) => {
      if (waiting === finish) waiting = null;
      window.clearTimeout(timer);
      resolve(clip);
    };
    const timer = window.setTimeout(() => finish(null), ANSWER_MS);
    waiting?.(null);
    waiting = finish;
    read();
  });
}

/** What the phone holds, and whether it was deleted from the list since it was copied. */
async function readPhone(): Promise<{ clip: Clip; gone: boolean } | null> {
  const bridge = window.Anime3rbAndroid;
  let clip: PhoneClip | null = null;
  if (bridge?.readClipboard) {
    clip = await askAndroid(() => bridge.readClipboard?.());
  } else {
    try {
      clip = { text: await navigator.clipboard.readText(), secret: false, copied: 0 };
    } catch {
      // Not allowed, or nothing there.
    }
  }
  if (!clip) return null;
  const { text, secret, copied } = clip;
  const when = deleted.get(text);
  // The same text copied again later is a new one.
  const gone = (when !== undefined && copied <= when) || (copied > 0 && readStored(DELETED_KEY) === String(copied));
  if (gone && copied) writeStored(DELETED_KEY, String(copied));
  return { clip: { text, secret }, gone };
}

/** Reads the phone's clipboard into the list, unless it was deleted there. Returns its text. */
export async function readClipboard(): Promise<string | null> {
  const phone = await readPhone();
  if (phone && !phone.gone) rememberClip(phone.clip);
  return phone?.clip.text ?? null;
}

/** Answers Android, and notes what is copied anywhere in the app. Returns a function that stops both. */
export function startClipboard(): () => void {
  window.__kuroganeClipboard = {
    wanted: () => waiting !== null,
    take: (text, secret, copied = 0) => waiting?.(text ? { text, secret, copied } : null),
  };
  loadPins();
  window.addEventListener(ACCOUNT_CHANGE_EVENT, loadPins);
  const onCopy = () => {
    const field = textField(document.activeElement);
    if (field && isPasswordField(field)) return;
    const text = field && field.selectionStart !== null
      ? field.value.slice(field.selectionStart, field.selectionEnd ?? undefined)
      : document.getSelection()?.toString() ?? "";
    rememberClip({ text, secret: false });
  };
  document.addEventListener("copy", onCopy, true);
  document.addEventListener("cut", onCopy, true);
  return () => {
    delete window.__kuroganeClipboard;
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, loadPins);
    document.removeEventListener("copy", onCopy, true);
    document.removeEventListener("cut", onCopy, true);
  };
}

declare global {
  interface Window {
    __kuroganeClipboard?: {
      wanted: () => boolean;
      take: (text: string | null, secret: boolean, copied?: number) => void;
    };
  }
}
