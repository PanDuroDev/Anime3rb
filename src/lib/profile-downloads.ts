import { invoke } from "@tauri-apps/api/core";
import { deviceStore } from "./device-store.ts";

/* Everything a profile keeps in IndexedDB, so that deleting the profile also
   deletes its episodes, songs and music files. */

type Transaction = ReturnType<typeof deviceStore>;

export const episodeRecords = deviceStore("anime3rb-episodes", "episodes");
export const songRecords = deviceStore("anime3rb-downloads", "songs");
export const musicFileRecords = deviceStore("anime3rb-music", "files", "id");

/** Deletes the records of the profiles `gone` names, without reading the files in them. */
const deleteRecords = (transaction: Transaction, gone: (accountId: string) => boolean) =>
  transaction("readwrite", (store) => {
    const request = store.index("accountId").openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (gone(String(cursor.key))) store.delete(cursor.primaryKey);
      cursor.continue();
    };
    return request;
  }).catch(() => undefined);

const deleteEverywhere = (gone: (accountId: string) => boolean) =>
  Promise.all([episodeRecords, songRecords, musicFileRecords].map((transaction) => deleteRecords(transaction, gone)));

/** Sent when downloads changed owner, so the lists read them again. */
export const DOWNLOADS_MOVED_EVENT = "kurogane:downloads-moved";

/** How many episodes, songs and music files a profile keeps on this device. */
export async function countDownloads(accountId: string): Promise<number> {
  const counts = await Promise.all([episodeRecords, songRecords, musicFileRecords].map((transaction) =>
    transaction("readonly", (store) => store.index("accountId").count(accountId)).catch(() => 0)));
  return counts.reduce((sum, count) => sum + count, 0);
}

type Owned = { accountId: string; key?: string };

/** Gives the downloads of one profile to another. What both have stays the other's own. */
export async function moveDownloads(from: string, to: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  // One after the other: songs are whole files, and each is read to be moved.
  for (const transaction of [episodeRecords, songRecords, musicFileRecords]) {
    await transaction("readwrite", (store) => {
      const request = store.index("accountId").openCursor(from);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const record = cursor.value as Owned;
        const moved = { ...record, accountId: to };
        if (record.key === undefined) {
          cursor.update(moved);
        } else {
          moved.key = to + record.key.slice(from.length);
          const taken = store.count(moved.key);
          taken.onsuccess = () => { if (!taken.result) store.put(moved); };
          cursor.delete();
        }
        cursor.continue();
      };
      return request;
    });
  }
  window.dispatchEvent(new Event(DOWNLOADS_MOVED_EVENT));
}

/** What can't be deleted now is deleted at the next start. */
export async function deleteProfileDownloads(accountId: string): Promise<void> {
  const episodes = await episodeRecords("readonly", (store) =>
    store.index("accountId").getAll(accountId) as IDBRequest<{ file: string }[]>).catch(() => []);
  await Promise.all(episodes.map(({ file }) => invoke("episode_file_remove", { id: file }).catch(() => undefined)));
  await deleteEverywhere((owner) => owner === accountId);
}

/** The video files go with the episodes' own sweep, which knows what is being downloaded. */
export async function sweepOrphanDownloads(kept: ReadonlySet<string>): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await deleteEverywhere((owner) => !kept.has(owner));
}
