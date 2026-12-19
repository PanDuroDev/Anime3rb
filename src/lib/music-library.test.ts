import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAccountStorage, getCurrentAccountId } from "./accounts";
import { readLikedItems, readRecentItems, removeLocalTrack } from "./music-library";
import { musicFileRecords } from "./profile-downloads";

const saved = (id: string, source: string) => ({
  item: { kind: "track", track: { id, source, title: id, artist: "A", fullLength: source !== "deezer", explicit: false } },
  savedAt: 1,
});

it("drops songs saved from Deezer, which the app no longer has", () => {
  const list = JSON.stringify([saved("deezer:1", "deezer"), saved("youtube:x1FV6IrjZCY", "youtube"), saved("audius:a1", "audius")]);
  getAccountStorage().setItem("music-recent", list);
  getAccountStorage().setItem("music-liked", list);
  const ids = (items: ReturnType<typeof readRecentItems>) =>
    items.map(({ item }) => (item.kind === "track" ? item.track.id : item.station.id));
  expect(ids(readRecentItems())).toEqual(["youtube:x1FV6IrjZCY", "audius:a1"]);
  expect(ids(readLikedItems())).toEqual(["youtube:x1FV6IrjZCY", "audius:a1"]);
  getAccountStorage().removeItem("music-recent");
  getAccountStorage().removeItem("music-liked");
});


beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function seedImportedTrack(id: string, accountId = getCurrentAccountId()) {
  await musicFileRecords("readwrite", (store) => store.put({
    id,
    accountId,
    track: {
      id,
      source: "local",
      title: "Imported song",
      artist: "Test artist",
      album: null,
      artwork: null,
      durationSeconds: 12,
      fullLength: true,
      explicit: false,
    },
    file: new Blob(["audio"], { type: "audio/mpeg" }),
    addedAt: 1,
  }) as IDBRequest<IDBValidKey>);
}

const stored = (id: string) => musicFileRecords("readonly", (store) => store.get(id) as IDBRequest<unknown>);

it("deletes an imported song without asking: the screens ask first", async () => {
  const id = "local:confirmed";
  await seedImportedTrack(id);
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const changed = vi.fn();
  window.addEventListener("anime3rb:music-local-change", changed);

  await removeLocalTrack(id);

  window.removeEventListener("anime3rb:music-local-change", changed);
  expect(confirm).not.toHaveBeenCalled();
  expect(await stored(id)).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(1);
});

it("leaves a song another profile added", async () => {
  const id = "local:other";
  await seedImportedTrack(id, "someone-else");
  const changed = vi.fn();
  window.addEventListener("anime3rb:music-local-change", changed);

  await removeLocalTrack(id);

  window.removeEventListener("anime3rb:music-local-change", changed);
  expect(await stored(id)).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();
});
