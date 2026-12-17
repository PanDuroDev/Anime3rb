/*
 * The clipboard of the phone keyboard: what the phone holds now, and what was
 * copied or pasted since the app was opened. The list is kept in memory only,
 * because copied text can be private.
 *
 * Android's WebView may not read the clipboard, so MainActivity.kt does it.
 * Pages inside embedded players can reach that bridge too; the text is handed
 * to this page only, and only while `wanted` says it asked.
 */
import { textField } from "./keyboard-typing";

export type Clip = {
  text: string;
  /** Marked as private by the app it was copied in, such as a password manager. */
  secret: boolean;
};

const LIMIT = 20;
const ANSWER_MS = 1500;

let clips: readonly Clip[] = [];
const listeners = new Set<() => void>();
let waiting: ((clip: Clip | null) => void) | null = null;

export const getClips = () => clips;

export function subscribeClips(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setClips(next: readonly Clip[]): void {
  clips = next;
  listeners.forEach((listener) => listener());
}

/** Puts a text first in the list. Private ones replace each other, so only the last is held. */
export function rememberClip(clip: Clip): void {
  if (!clip.text.trim() || clips[0]?.text === clip.text) return;
  setClips([clip, ...clips.filter((entry) => entry.text !== clip.text && !(clip.secret && entry.secret))].slice(0, LIMIT));
}

export function forgetClips(): void {
  setClips([]);
}

function askAndroid(read: () => void): Promise<Clip | null> {
  return new Promise((resolve) => {
    const finish = (clip: Clip | null) => {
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

/** Reads the phone's clipboard into the list. */
export async function readClipboard(): Promise<void> {
  const bridge = window.Anime3rbAndroid;
  let clip: Clip | null = null;
  if (bridge?.readClipboard) {
    clip = await askAndroid(() => bridge.readClipboard?.());
  } else {
    try {
      clip = { text: await navigator.clipboard.readText(), secret: false };
    } catch {
      // Not allowed, or nothing there.
    }
  }
  if (clip) rememberClip(clip);
}

/** Answers Android, and notes what is copied anywhere in the app. Returns a function that stops both. */
export function startClipboard(): () => void {
  window.__kuroganeClipboard = {
    wanted: () => waiting !== null,
    take: (text, secret) => waiting?.(text ? { text, secret } : null),
  };
  const onCopy = () => {
    const field = textField(document.activeElement);
    if (field?.type === "password") return;
    const text = field && field.selectionStart !== null
      ? field.value.slice(field.selectionStart, field.selectionEnd ?? undefined)
      : document.getSelection()?.toString() ?? "";
    rememberClip({ text, secret: false });
  };
  document.addEventListener("copy", onCopy, true);
  document.addEventListener("cut", onCopy, true);
  return () => {
    delete window.__kuroganeClipboard;
    document.removeEventListener("copy", onCopy, true);
    document.removeEventListener("cut", onCopy, true);
  };
}

declare global {
  interface Window {
    __kuroganeClipboard?: {
      wanted: () => boolean;
      take: (text: string | null, secret: boolean) => void;
    };
  }
}
