/*
 * Typing by voice for the phone keyboard. Android's own speech service listens
 * (VoiceTyping.kt) and hands over the words as they are heard; each answer
 * replaces the one before it, until the last.
 *
 * Pages inside embedded players can reach the bridge too, so Android asks this
 * page whether it wants to listen, and answers this page only.
 */
import { insertText, textBefore, type TextField } from "./keyboard-typing";
import { getMusicPlayerState, togglePlay } from "./music-player";

export type VoiceProblem = "denied" | "unavailable" | "language" | "network" | "nothing" | "failed";
export type VoiceState = { status: "off" } | { status: "listening" } | { status: "problem"; problem: VoiceProblem };

type Answer = { text?: string; final?: boolean; problem?: VoiceProblem };

/** How long a problem stays on the keyboard. */
const PROBLEM_MS = 3500;

const OFF: VoiceState = { status: "off" };
let state: VoiceState = OFF;
let timer = 0;
const listeners = new Set<() => void>();

/** Where the words go, and what is there from the last answer. */
let session: { field: TextField; start: number; heard: string; value: string; music: boolean } | null = null;

export const getVoice = () => state;

export function subscribeVoice(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setState(next: VoiceState): void {
  window.clearTimeout(timer);
  state = next;
  if (next.status === "problem") timer = window.setTimeout(() => setState(OFF), PROBLEM_MS);
  listeners.forEach((listener) => listener());
}

/** Whether this phone can listen. */
export function canTypeByVoice(): boolean {
  try {
    return window.Anime3rbAndroid?.canListen?.() ?? false;
  } catch {
    return false;
  }
}

function end(next: VoiceState): void {
  const music = session?.music;
  session = null;
  // Only if nothing else has changed it in the meantime.
  if (music && getMusicPlayerState().status === "paused") togglePlay();
  setState(next);
}

/** Puts the words heard so far in place of the earlier ones. */
function hear(text: string): void {
  if (!session || !text) return;
  const { field, start, heard, value } = session;
  // Typed in, emptied or left since: the words no longer have a place.
  if (!field.isConnected || field.value !== value) {
    stopVoice();
    return;
  }
  field.setSelectionRange(start, start + heard.length);
  const spaced = /\S$/.test(textBefore(field)) ? ` ${text}` : text;
  insertText(field, spaced);
  session.value = field.value;
  // What fitted in the field, which can be less.
  session.heard = field.value.slice(start, field.selectionStart ?? start);
}

function answer({ text, final, problem }: Answer): void {
  if (!session) return;
  if (problem) {
    end({ status: "problem", problem });
    return;
  }
  hear(text ?? "");
  if (final && session) end(OFF);
}

/** Listens, in a language such as "ar-SA", and types into the field at its cursor. */
export function startVoice(field: TextField, tag: string): void {
  const bridge = window.Anime3rbAndroid;
  if (session || !bridge?.startListening) return;
  const start = field.selectionStart;
  if (start === null) return;
  // Music would be heard as words.
  const music = getMusicPlayerState().status === "playing";
  if (music) togglePlay();
  const selected = field.value.slice(start, field.selectionEnd ?? start);
  session = { field, start, heard: selected, value: field.value, music };
  window.__kuroganeVoice = { wanted: () => session !== null, answer };
  setState({ status: "listening" });
  bridge.startListening(tag);
}

export function stopVoice(): void {
  if (!session) return;
  end(OFF);
  window.Anime3rbAndroid?.stopListening?.();
}

declare global {
  interface Window {
    __kuroganeVoice?: {
      wanted: () => boolean;
      answer: (answer: Answer) => void;
    };
  }
}
