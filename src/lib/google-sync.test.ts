import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { announceAccountChange, createAccount, getAccountStorage, getCurrentAccountId, GOOGLE_SYNC_KEY, resetAccountsForTests } from "./accounts";
import { PROGRESS_STORAGE_KEY, readProgress, removeProgress, saveProgress, type Progress } from "./api";
import { connectSync, createAccountWithGoogle, deleteSyncedCopy, disconnectSync, makeNewCopy, syncNow } from "./google-sync";
import { readLikedItems, toggleLiked } from "./music-library";
import { addPersonalLibraryRecord, readPersonalLibrary, removePersonalLibraryRecord } from "./personal-library";
import { readPreferences, setPreference } from "./preferences";

const SHOW = "https://anime3rb.com/titles/one-piece";
const episode = (number: number, time: number, at = Date.now()): Progress => ({
  url: `${SHOW}/episode-${number}`, name: `Episode ${number}`, anime: "One Piece", image: "", time, duration: 1400, at,
} as Progress);
const song = (id: string) => ({
  kind: "track", track: { id, source: "audius", title: id, artist: "A", album: null, artwork: null, durationSeconds: 1, fullLength: true, explicit: false },
} as Parameters<typeof toggleLiked>[0]);

/* Drive, as google.rs shows it. */
let drive: { contents: string; revision: number } | null;
let email: string;
let failWrites: boolean;
/** Runs once, between a device's read and its write. */
let between: (() => void) | null;
function answer(command: string, values: Record<string, unknown> = {}): unknown {
  switch (command) {
    case "google_available": return true;
    case "google_connect": return { displayName: "Dev", emailAddress: email };
    case "google_sync_read": {
      if (!drive) return { file: null, revision: null, contents: null };
      const revision = String(drive.revision);
      return { file: "id", revision, contents: values.known === revision ? null : drive.contents };
    }
    case "google_sync_write": {
      if (failWrites) throw "Google could not be reached.";
      const act = between;
      between = null;
      act?.();
      drive = { contents: values.contents as string, revision: (drive?.revision ?? 0) + 1 };
      return String(drive.revision);
    }
    case "google_sync_delete": drive = null; return null;
    default: return null;
  }
}

/* Each device has its own storage. */
const devices = new Map<string, Record<string, string>>();
let device = "";
function use(name: string): void {
  if (device) devices.set(device, { ...localStorage });
  device = name;
  localStorage.clear();
  for (const [key, value] of Object.entries(devices.get(name) ?? {})) localStorage.setItem(key, value);
  resetAccountsForTests();
  announceAccountChange();
}
const link = () => JSON.parse(getAccountStorage().getItem(GOOGLE_SYNC_KEY) ?? "null");
const times = () => readProgress().map(({ name, time }) => [name, time]);
const writes = () => invoke.mock.calls.filter(([command]) => command === "google_sync_write").length;
let clock = 0;
const later = (ms = 60_000) => vi.setSystemTime(clock += ms);

async function connectOn(name: string, fill?: () => void) {
  use(name);
  await createAccount({ displayName: name });
  fill?.();
  expect(await connectSync()).toBe(true);
  await syncNow();
  later();
}
async function syncOn(name: string) {
  use(name);
  await syncNow();
  later();
}

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
  vi.useFakeTimers({ toFake: ["Date"] });
  clock = Date.UTC(2026, 11, 17);
  later(0);
  devices.clear();
  device = "";
  drive = null;
  email = "me@example.com";
  failWrites = false;
  between = null;
  invoke.mockReset().mockImplementation(async (command: string, values?: Record<string, unknown>) => answer(command, values));
});

it("brings a profile to a second device, and joins what both had", async () => {
  await connectOn("pc", () => {
    saveProgress(episode(1, 300));
    addPersonalLibraryRecord({ url: SHOW, name: "One Piece", image: "", lists: ["favorites"] });
    toggleLiked(song("a"));
    setPreference("autoNext", true);
    setPreference("theme", "light");
  });
  setPreference("autoSkipOpening", true);
  await syncNow();
  later();

  await connectOn("phone", () => {
    saveProgress(episode(2, 50));
    addPersonalLibraryRecord({ url: SHOW, name: "One Piece", image: "", lists: ["watchlist"] });
    setPreference("theme", "dark");
  });
  expect(times().sort()).toEqual([["Episode 1", 300], ["Episode 2", 50]]);
  expect([...readPersonalLibrary()[0].lists].sort()).toEqual(["favorites", "watchlist"]);
  expect(readLikedItems()).toHaveLength(1);
  expect(readPreferences()).toMatchObject({ autoNext: true, autoSkipOpening: true, theme: "dark" });

  await syncOn("pc");
  expect(times()).toHaveLength(2);
  expect([...readPersonalLibrary()[0].lists].sort()).toEqual(["favorites", "watchlist"]);
});

it("sends removals and changes, and nothing when nothing changed", async () => {
  await connectOn("pc", () => {
    saveProgress(episode(1, 300));
    saveProgress(episode(2, 300));
    addPersonalLibraryRecord({ url: SHOW, name: "One Piece", image: "", lists: ["favorites"] });
    toggleLiked(song("a"));
  });
  await connectOn("phone");
  await syncOn("pc");
  const before = writes();
  await syncOn("phone");
  await syncOn("pc");
  expect(writes()).toBe(before);

  use("phone");
  removeProgress([episode(1, 0).url]);
  removePersonalLibraryRecord(SHOW);
  toggleLiked(song("a"));
  saveProgress(episode(2, 10));
  setPreference("autoNext", true);
  await syncOn("phone");
  await syncOn("pc");
  expect(times()).toEqual([["Episode 2", 10]]);
  expect(readPersonalLibrary()).toHaveLength(0);
  expect(readLikedItems()).toHaveLength(0);
  expect(readPreferences().autoNext).toBe(true);

  // Saved again after the removal: it stays.
  addPersonalLibraryRecord({ url: SHOW, name: "One Piece", image: "", lists: ["watchlist"] });
  await syncOn("pc");
  await syncOn("phone");
  expect(readPersonalLibrary()).toMatchObject([{ lists: ["watchlist"] }]);
});

it("loses nothing when two devices write at the same moment or a write fails", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  await connectOn("phone");
  await syncOn("pc");

  // The phone reads, the computer writes, then the phone writes over it.
  use("pc");
  saveProgress(episode(2, 20));
  await syncOn("pc");
  const fromPc = drive!.contents;
  use("phone");
  saveProgress(episode(3, 30));
  // The phone's file never had the computer's episode 2.
  drive = { contents: JSON.stringify({ ...JSON.parse(fromPc), items: Object.fromEntries(
    Object.entries(JSON.parse(fromPc).items as Record<string, { value?: { name?: string } }>).filter(([, item]) => item.value?.name !== "Episode 2"),
  ) }), revision: drive!.revision + 5 };
  await syncOn("phone");
  expect(times()).toHaveLength(2);
  await syncOn("pc");
  expect(times()).toHaveLength(3);
  await syncOn("phone");
  expect(times()).toHaveLength(3);

  failWrites = true;
  saveProgress(episode(4, 40));
  await syncOn("phone");
  failWrites = false;
  await syncOn("phone");
  await syncOn("pc");
  expect(times()).toHaveLength(4);
});

it("keeps what is watched while it is syncing", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  saveProgress(episode(1, 400));
  between = () => { later(); saveProgress(episode(1, 500)); };
  await syncNow();
  expect(times()).toEqual([["Episode 1", 500]]);
  await syncOn("pc");
  await connectOn("phone");
  expect(times()).toEqual([["Episode 1", 500]]);
});

it("makes one title of the same work saved from two providers, and removes it once", async () => {
  const add = (url: string) => addPersonalLibraryRecord({ url, name: "One Piece", image: "", lists: ["favorites"], canonicalWorkId: "mal:21" });
  await connectOn("pc", () => add(SHOW));
  await connectOn("phone", () => add("https://cinemana.example/one-piece"));
  expect(readPersonalLibrary()).toHaveLength(1);
  await syncOn("pc");
  expect(readPersonalLibrary()).toHaveLength(1);
  removePersonalLibraryRecord(readPersonalLibrary()[0]);
  await syncOn("pc");
  await syncOn("phone");
  expect(readPersonalLibrary()).toHaveLength(0);
  await syncOn("pc");
  expect(readPersonalLibrary()).toHaveLength(0);
});

it("does not take damaged data for an empty profile", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  const before = drive!.contents;
  getAccountStorage().setItem(PROGRESS_STORAGE_KEY, "{damaged");
  await syncNow();
  expect(drive!.contents).toBe(before);
});

it("refuses a file from a newer app and leaves both sides alone", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  drive = { contents: JSON.stringify({ format: "kurogane-sync", version: 2, items: {} }), revision: 9 };
  saveProgress(episode(2, 20));
  await syncNow();
  expect(drive.revision).toBe(9);
  expect(times()).toHaveLength(2);
});

it("stops when the copy was deleted or the sign-in ended, until the person says so", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  await connectOn("phone");
  await deleteSyncedCopy();
  expect(link()).toBeNull();
  expect(times()).toHaveLength(1);

  await syncOn("pc");
  expect(link().stopped).toBe("deleted");
  expect(drive).toBeNull();
  await makeNewCopy();
  expect(drive).not.toBeNull();

  invoke.mockImplementationOnce(async () => { throw "google:reconnect"; });
  await syncNow();
  expect(link().stopped).toBe("reconnect");
  const { known } = link();
  expect(await connectSync()).toBe(true);
  expect(link()).toMatchObject({ known, email });
  expect(link().stopped).toBeUndefined();
  await syncNow();

  await disconnectSync();
  expect(link()).toBeNull();
  expect(invoke).toHaveBeenCalledWith("google_forget", { profile: getCurrentAccountId() });
  expect(drive).not.toBeNull();
});

it("makes a profile from Google, once per account on a device, and none when cancelled", async () => {
  await connectOn("pc", () => saveProgress(episode(1, 300)));
  use("phone");
  invoke.mockImplementationOnce(async () => { throw "google:cancelled"; });
  expect(await createAccountWithGoogle()).toBe(false);
  expect(getCurrentAccountId()).toBe("guest");
  expect(await createAccountWithGoogle()).toBe(true);
  await syncNow();
  expect(times()).toEqual([["Episode 1", 300]]);

  await expect(createAccountWithGoogle()).rejects.toThrow("Dev on this device already syncs with me@example.com.");
  await createAccount({ displayName: "Second" });
  await expect(connectSync()).rejects.toThrow("already syncs");
  email = "other@example.com";
  expect(await connectSync()).toBe(true);
});
