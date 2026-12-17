import { invoke } from "@tauri-apps/api/core";
import { errorText } from "./text.ts";

/*
 * Signing in to Google, for the copy of a profile in its person's own Drive
 * (google-sync.ts). Computers sign in through the browser and keep it in Rust
 * (google.rs), so no token comes here. On Android the phone's Play services
 * give a token for an hour (GoogleAccess.kt), which is passed on and not kept.
 */

export type GooglePerson = { name: string; email: string };

/** The sign-in ended or was taken back: only the person can make a new one. */
export class GoogleReconnectError extends Error {
  constructor() {
    super("Google needs you to connect again.");
    this.name = "GoogleReconnectError";
  }
}
/** The person changed their mind, which is no problem to report. */
export class GoogleCancelledError extends Error {
  constructor() {
    super("Not connected.");
    this.name = "GoogleCancelledError";
  }
}

function explain(error: unknown): Error {
  const text = errorText(error);
  if (text === "google:reconnect") return new GoogleReconnectError();
  if (text === "google:cancelled") return new GoogleCancelledError();
  if (text === "google:gone") return new Error("The copy in Google Drive was deleted. Try again.");
  return error instanceof Error ? error : new Error(text);
}

export async function askRust<T>(command: string, values: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, values);
  } catch (error) {
    throw explain(error);
  }
}

/* ---------- Android ---------- */

type PhoneAnswer = { token?: string; email?: string; problem?: string };
const PHONE_PROBLEMS: Record<string, string> = {
  network: "Google could not be reached. Check the connection and try again.",
  unavailable: "This phone has no working Google Play services, which the sync needs.",
  signature: "Google does not know this build of the app. Install the release from GitHub.",
};
/** Longer than anyone takes to choose an account. Without being asked anything, seconds. */
const PHONE_PATIENCE_MS = { asking: 5 * 60_000, quiet: 30_000 };

let lastRequest = 0;
let waiting: { id: number; answer: (answer: PhoneAnswer) => void } | null = null;

const phone = () => (typeof window === "undefined" ? undefined : window.Anime3rbAndroid);

function askPhone(email: string, ask: boolean): Promise<{ token: string; email: string }> {
  return new Promise((resolve, reject) => {
    waiting?.answer({ problem: "cancelled" });
    const id = ++lastRequest;
    const timer = window.setTimeout(() => waiting?.id === id && waiting.answer({ problem: "failed" }),
      ask ? PHONE_PATIENCE_MS.asking : PHONE_PATIENCE_MS.quiet);
    waiting = {
      id,
      answer: ({ token, email: whose, problem }) => {
        window.clearTimeout(timer);
        waiting = null;
        if (token) resolve({ token, email: whose ?? email });
        else if (problem === "cancelled") reject(new GoogleCancelledError());
        else if (problem === "reconnect") reject(new GoogleReconnectError());
        else reject(new Error(PHONE_PROBLEMS[problem ?? ""] ?? "Google did not accept the sign-in. Try again."));
      },
    };
    window.__kuroganeGoogle = {
      wanted: (asked) => waiting?.id === asked,
      answer: (asked, answer) => { if (waiting?.id === asked) waiting.answer(answer); },
    };
    phone()?.askGoogle?.(id, email, ask);
  });
}

/* ---------- Both ---------- */

let available: Promise<boolean> | null = null;
/** Not in builds without the client's secret, nor on iOS. */
export const googleAvailable = (): Promise<boolean> =>
  available ??= phone() ? Promise.resolve(Boolean(phone()?.askGoogle)) : invoke<boolean>("google_available").then(Boolean, () => false);

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (length: number) => base64Url(crypto.getRandomValues(new Uint8Array(length)));

/** Asks the person to sign in and allow the app its own folder, and keeps that for `profile`. */
export async function connectGoogle(profile: string): Promise<GooglePerson> {
  type Person = { displayName: string; emailAddress: string };
  if (phone()) {
    const { token, email } = await askPhone("", true);
    const person = await askRust<Person>("google_person", { token });
    return { name: person.displayName, email };
  }
  const verifier = random(48);
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const person = await askRust<Person>("google_connect", { profile, verifier, challenge, state: random(24) });
  return { name: person.displayName, email: person.emailAddress };
}

export function cancelGoogle(): void {
  if (phone()) waiting?.answer({ problem: "cancelled" });
  else void invoke("google_connect_cancel").catch(() => undefined);
}

/** Null on computers, where Rust has its own. */
export const googleToken = async (email: string): Promise<string | null> =>
  phone() ? (await askPhone(email, false)).token : null;

/** Forgets the sign-in on this device. What is in Drive stays. */
export async function forgetGoogle(profile: string): Promise<void> {
  await invoke("google_forget", { profile }).catch(() => undefined);
}

declare global {
  interface Window {
    __kuroganeGoogle?: {
      wanted: (id: number) => boolean;
      answer: (id: number, answer: PhoneAnswer) => void;
    };
  }
}
