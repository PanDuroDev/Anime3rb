import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it } from "vitest";
import { journaled, journalWritten, replayJournal, resetJournalForTests } from "./write-journal";

const storage = () => journaled(localStorage);
const history = (time: number) => JSON.stringify([{ time }, ...Array.from({ length: 500 }, (_, row) => ({ row, name: "حلقة" }))]);

/** What localStorage had on disk, brought back as a hard kill would. */
const killed = async (disk: Record<string, string>) => {
  await journalWritten();
  resetJournalForTests();
  localStorage.clear();
  for (const [key, value] of Object.entries(disk)) localStorage.setItem(key, value);
  await replayJournal();
};
const onDisk = () => ({ ...localStorage }) as Record<string, string>;
const entries = () => new Promise<{ key: string; text?: string }[]>((resolve, reject) => {
  const open = indexedDB.open("anime3rb-journal", 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const request = open.result.transaction("writes").objectStore("writes").getAll();
    request.onsuccess = () => { open.result.close(); resolve(request.result); };
  };
});

beforeEach(() => {
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  resetJournalForTests();
});

it("brings back saves and removals the browser had not written", async () => {
  storage().setItem("a", "old");
  storage().setItem("b", "kept");
  const disk = onDisk();
  storage().setItem("a", "new");
  storage().removeItem("b");
  storage().setItem("c", "added");
  await killed(disk);
  expect(onDisk()).toMatchObject({ a: "new", c: "added" });
  expect(localStorage.getItem("b")).toBeNull();
});

it("writes only what changed in a long history, and puts it together again", async () => {
  const disk = onDisk();
  for (const time of [1, 5, 10, 15000]) {
    storage().setItem("history", history(time));
    await journalWritten();
  }
  const patch = (await entries()).find((entry) => entry.key === "patch|history");
  expect(patch?.text?.length).toBeLessThan(10);
  await killed(disk);
  expect(localStorage.getItem("history")).toBe(history(15000));
  // And again, when the app is killed before the browser writes that.
  await killed(disk);
  expect(localStorage.getItem("history")).toBe(history(15000));
});

it("leaves data the browser did write alone, and forgets it", async () => {
  storage().setItem("a", "journaled");
  const disk = onDisk();
  disk.a = "changed later by a version without the journal";
  await killed(disk);
  expect(localStorage.getItem("a")).toBe(disk.a);
  expect(await entries()).toEqual([]);
});

it("keeps nothing of a deleted value", async () => {
  storage().setItem("history", history(1));
  await journalWritten();
  storage().setItem("history", history(2));
  await journalWritten();
  storage().removeItem("history");
  await journalWritten();
  expect(JSON.stringify(await entries())).not.toContain("حلقة");
});

it("works without IndexedDB", async () => {
  // @ts-expect-error Some WebViews have none.
  globalThis.indexedDB = undefined;
  await replayJournal();
  storage().setItem("a", "1");
  expect(localStorage.getItem("a")).toBe("1");
});
