import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { createAccount, getAccountStorage, GUEST_ACCOUNT_ID, PINNED_CLIPS_KEY, resetAccountsForTests, signOut } from "./accounts";
import { readProgress, saveProgress, type Progress } from "./api";
import { readLikedItems, toggleLiked } from "./music-library";
import { addPersonalLibraryRecord, readPersonalLibrary } from "./personal-library";
import { readPreferences, setPreference } from "./preferences";
import { moveGuestData, readGuestData } from "./profile-data";
import { episodeRecords, musicFileRecords, songRecords } from "./profile-downloads";

const episode = (number: number, time: number): Progress => ({
  url: `https://anime3rb.com/titles/one-piece/episode-${number}`,
  name: `Episode ${number}`, anime: "One Piece", image: "", time, duration: 1400, at: 1000 + number,
} as Progress);
const song = (id: string) => ({
  kind: "track", track: { id, source: "audius", title: id, artist: "A", album: null, artwork: null, durationSeconds: 1, fullLength: true, explicit: false },
} as Parameters<typeof toggleLiked>[0]);
const guestKeys = () => Object.keys(localStorage).filter((key) => key.startsWith("a3:account:guest:"));

beforeEach(() => {
  localStorage.clear();
  resetAccountsForTests();
  vi.stubGlobal("crypto", webcrypto);
  globalThis.indexedDB = new IDBFactory();
});

async function fillGuest() {
  saveProgress(episode(1, 300));
  addPersonalLibraryRecord({ url: "https://anime3rb.com/titles/one-piece", name: "One Piece", image: "", lists: ["favorites"] });
  toggleLiked(song("a"));
  setPreference("autoNext", false);
  const guest = getAccountStorage(GUEST_ACCOUNT_ID);
  guest.setItem(PINNED_CLIPS_KEY, JSON.stringify(["pinned"]));
  guest.setItem("a3:volume", "0.4");
  guest.setItem("a3:playback-server:one", "server");
  for (const transaction of [episodeRecords, songRecords]) {
    await transaction("readwrite", (store) => store.put({ key: "guest|x", file: "file", accountId: GUEST_ACCOUNT_ID }));
  }
  await musicFileRecords("readwrite", (store) => store.put({ id: "local:x", accountId: GUEST_ACCOUNT_ID }));
}

it("moves everything the guest has into a new profile, settings too", async () => {
  expect(await readGuestData()).toBeNull();
  await fillGuest();
  expect(await readGuestData()).toEqual({ episodes: 1, titles: 1, songs: 1, downloads: 3 });

  const account = await createAccount({ displayName: "Me" });
  expect(readProgress()).toHaveLength(0);
  await moveGuestData();

  expect(readProgress()).toMatchObject([{ time: 300 }]);
  expect(readPersonalLibrary()).toHaveLength(1);
  expect(readLikedItems()).toHaveLength(1);
  expect(readPreferences().autoNext).toBe(false);
  const own = getAccountStorage(account.id);
  expect(own.getItem(PINNED_CLIPS_KEY)).toBe('["pinned"]');
  expect(own.getItem("a3:volume")).toBe("0.4");
  expect(own.getItem("a3:playback-server:one")).toBe("server");
  expect(await episodeRecords("readonly", (store) => store.getAll())).toEqual([{ key: `${account.id}|x`, file: "file", accountId: account.id }]);
  expect(await musicFileRecords("readonly", (store) => store.getAll())).toEqual([{ id: "local:x", accountId: account.id }]);

  expect(guestKeys()).toEqual([]);
  expect(await readGuestData()).toBeNull();
  signOut();
  expect(readProgress()).toHaveLength(0);
  expect(readPersonalLibrary()).toHaveLength(0);
});

it("joins the guest's data to a profile that has its own, and keeps the profile's settings and downloads", async () => {
  await fillGuest();
  const account = await createAccount({ displayName: "Me" });
  saveProgress(episode(1, 900));
  saveProgress(episode(2, 50));
  toggleLiked(song("b"));
  setPreference("autoNext", true);
  getAccountStorage().setItem("a3:volume", "0.9");
  await songRecords("readwrite", (store) => store.put({ key: `${account.id}|x`, file: "mine", accountId: account.id }));

  await moveGuestData();
  expect(readProgress().map(({ time }) => time).sort()).toEqual([50, 900]);
  expect(readLikedItems()).toHaveLength(2);
  expect(readPreferences().autoNext).toBe(true);
  expect(getAccountStorage().getItem("a3:volume")).toBe("0.9");
  expect(await songRecords("readonly", (store) => store.getAll())).toEqual([{ key: `${account.id}|x`, file: "mine", accountId: account.id }]);
  expect(guestKeys()).toEqual([]);
});

it("leaves damaged guest data where it is", async () => {
  getAccountStorage(GUEST_ACCOUNT_ID).setItem("a3:progress", "{damaged");
  await createAccount({ displayName: "Me" });
  await moveGuestData();
  expect(localStorage.getItem("a3:account:guest:progress")).toBe("{damaged");
});

it("still moves when the device has no room for both copies, and loses nothing when there is no room at all", async () => {
  saveProgress(episode(1, 300));
  const account = await createAccount({ displayName: "Me" });
  const key = `a3:account:${account.id}:progress`;
  const full = () => { throw new DOMException("full", "QuotaExceededError"); };
  const real = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
    if (name === key) full();
    real.call(this, name, value);
  });
  await expect(moveGuestData()).rejects.toThrow(/storage is full/);
  expect(localStorage.getItem("a3:account:guest:progress")).toContain("episode-1");

  spy.mockImplementation(function (this: Storage, name, value) {
    if (name === key && this.getItem("a3:account:guest:progress") !== null) full();
    real.call(this, name, value);
  });
  await moveGuestData();
  spy.mockRestore();
  expect(readProgress()).toHaveLength(1);
});
