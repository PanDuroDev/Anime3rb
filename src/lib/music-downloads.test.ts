import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import type { MusicTrack } from "./music-api";

const api = vi.hoisted(() => ({
  musicDownload: vi.fn(),
  musicImageBlob: vi.fn(),
  musicLyrics: vi.fn(),
}));
vi.mock("./music-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./music-api")>()), ...api }));

const song = (id: string, more: Partial<MusicTrack> = {}): MusicTrack => ({
  id, source: "animethemes", title: id, artist: "A", artwork: `https://art.example/${id}`, fullLength: true, explicit: false, ...more,
});
const lyrics = { plain: "words", instrumental: false };

let downloads: typeof import("./music-downloads");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  api.musicDownload.mockReset().mockImplementation(async (_track, progress) => {
    progress({ received: 2, total: 4 });
    return { file: new Blob(["song"], { type: "audio/ogg" }) };
  });
  api.musicImageBlob.mockReset().mockResolvedValue(new Blob(["art"], { type: "image/png" }));
  api.musicLyrics.mockReset().mockResolvedValue(lyrics);
  downloads = await import("./music-downloads");
});

it("offers only songs whose source offers them", () => {
  expect(downloads.canDownload(song("animethemes:1"))).toBe(true);
  expect(downloads.canDownload(song("audius:1", { source: "audius", downloadable: true }))).toBe(true);
  expect(downloads.canDownload(song("audius:2", { source: "audius" }))).toBe(false);
  expect(downloads.canDownload(song("youtube:1", { source: "youtube", downloadable: true }))).toBe(false);
});

it("keeps the song, its cover and its lyrics for a later start", async () => {
  const track = song("animethemes:1");
  await downloads.downloadSong(track);
  vi.resetModules();
  const later = await import("./music-downloads");
  expect(await later.downloadedFile(track.id)).toBeTruthy();
  expect(await later.downloadedCover(track.artwork!)).toBeTruthy();
  api.musicLyrics.mockClear();
  expect(await later.songLyrics(track)).toEqual(lyrics);
  expect(api.musicLyrics).not.toHaveBeenCalled();
});

it("still keeps a song whose cover and lyrics can't be fetched", async () => {
  api.musicImageBlob.mockRejectedValue(new Error("no"));
  api.musicLyrics.mockRejectedValue(new Error("no"));
  await downloads.downloadSong(song("animethemes:1"));
  expect(await downloads.downloadedFile("animethemes:1")).toBeTruthy();
  expect(await downloads.downloadedCover("https://art.example/animethemes:1")).toBeNull();
});

it("doesn't download twice, and forgets a removed song", async () => {
  const track = song("animethemes:1");
  await Promise.all([downloads.downloadSong(track), downloads.downloadSong(track)]);
  await downloads.downloadSong(track);
  expect(api.musicDownload).toHaveBeenCalledTimes(1);
  await downloads.removeDownload(track.id);
  expect(await downloads.downloadedFile(track.id)).toBeNull();
});

it("goes on after a failed song, which can be tried again", async () => {
  api.musicDownload.mockRejectedValueOnce(new Error("HTTP 500"));
  const first = song("animethemes:1");
  await Promise.all([downloads.downloadSong(first), downloads.downloadSong(song("animethemes:2"))]);
  await vi.waitFor(async () => expect(await downloads.downloadedFile("animethemes:2")).toBeTruthy());
  expect(await downloads.downloadedFile(first.id)).toBeNull();
  await downloads.downloadSong(first);
  await vi.waitFor(async () => expect(await downloads.downloadedFile(first.id)).toBeTruthy());
});
