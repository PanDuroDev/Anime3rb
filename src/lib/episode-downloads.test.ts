import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Anime, Episode } from "./api";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string, scheme: string) => `http://${scheme}.localhost/${encodeURIComponent(path)}`,
  Channel: class { onmessage: ((value: unknown) => void) | null = null; },
}));

const TITLE = "https://anime3rb.com/titles/one-piece";
const episode = (number: number): Episode => ({ number, name: `Episode ${number}`, url: `https://anime3rb.com/episode/one-piece/${number}` });
const anime: Anime = {
  name: "One Piece", url: TITLE, image: "https://images.anime3rb.com/one-piece.webp", description: "", genres: [],
  episodes: [1, 2, 3].map(episode), related: [],
};

/** The files "on disk". */
let files: Set<string>;
let download: (id: string, progress: (received: number) => void) => Promise<number>;
let downloads: typeof import("./episode-downloads");

const restart = async () => {
  vi.resetModules();
  downloads = await import("./episode-downloads");
};

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  files = new Set();
  download = async (id, progress) => {
    progress(50);
    files.add(id);
    return 100;
  };
  invoke.mockReset().mockImplementation(async (command: string, args: Record<string, never>) => {
    switch (command) {
      case "episode_download_options":
        return [{ res: 1080, size: 200, link: "l1080" }, { res: 720, size: 100, link: "l720" }];
      case "episode_download":
        return download(args.id, (received) => (args.onProgress as { onmessage(value: number): void }).onmessage(received));
      case "episode_file_check":
        return 100;
      case "episode_file_remove":
        files.delete(args.id);
        return undefined;
      case "episode_files_sweep": {
        const keep = args.keep as string[];
        for (const file of [...files]) if (!keep.includes(file)) files.delete(file);
        return keep.filter((file) => files.has(file));
      }
      case "image_bytes":
        return new Uint8Array([9, ...new TextEncoder().encode("image/png"), 1]).buffer;
      default:
        throw new Error(`Unexpected ${command}`);
    }
  });
  await restart();
});

afterEach(() => {
  delete window.Anime3rbAndroid;
});

it("offers Anime3rb's episodes only", () => {
  expect(downloads.canDownloadEpisode(episode(1).url)).toBe(true);
  expect(downloads.canDownloadEpisode("https://akwam.com.co/episode/1/a")).toBe(false);
});

it("plays a kept episode from the device after a restart", async () => {
  await downloads.downloadEpisode(anime, episode(2), 720);
  expect(invoke).toHaveBeenCalledWith("episode_download", expect.objectContaining({ link: "l720" }));
  await restart();
  const [file] = files;
  const kept = await downloads.downloadedEpisode(episode(2).url);
  expect(kept?.sources).toEqual([expect.objectContaining({ src: `http://stream.localhost/episode%2F${file}`, res: 720, serverId: "downloads" })]);
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeNull();
});

it("opens the title with only its kept episodes, in order, and its cover", async () => {
  await downloads.downloadEpisode(anime, episode(3), 720);
  await downloads.downloadEpisode(anime, episode(1), 1080);
  await restart();
  expect((await downloads.downloadedAnime(TITLE))?.episodes.map((item) => item.number)).toEqual([1, 3]);
  expect(await downloads.downloadedPoster(anime.image)).toBeTruthy();
  expect(await downloads.downloadedAnime("https://anime3rb.com/titles/naruto")).toBeNull();
});

it("doesn't list an episode whose file is gone, and clears files no one lists", async () => {
  await downloads.downloadEpisode(anime, episode(1), 720);
  files = new Set(["cut-off"]);
  await restart();
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeNull();
  expect(files.size).toBe(0);
});

it("goes on after a failed episode, which can be tried again", async () => {
  const works = download;
  download = async () => { throw "The download window was closed"; };
  await downloads.downloadEpisode(anime, episode(1), 720);
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeNull();
  download = works;
  await Promise.all([downloads.downloadEpisode(anime, episode(2), 720), downloads.downloadEpisode(anime, episode(1), 720)]);
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeTruthy();
  expect(await downloads.downloadedEpisode(episode(2).url)).toBeTruthy();
});

it("removes the file with the episode", async () => {
  await downloads.downloadEpisode(anime, episode(1), 720);
  const [file] = files;
  await downloads.removeEpisode({ file, anime, episode: episode(1), res: 720, size: 100, addedAt: 0 });
  expect(files.size).toBe(0);
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeNull();
});

it("downloads through the activity on Android", async () => {
  const answers = [{ state: "checking" }, { state: "downloading", received: 10, total: 90 }, { state: "done" }];
  const start = vi.fn((_link: string, id: string, _title: string) => Boolean(files.add(id)));
  window.Anime3rbAndroid = {
    setPlayerUiState: vi.fn(),
    setPlayerPlaybackActive: vi.fn(),
    startEpisodeDownload: start,
    episodeDownloadStatus: () => JSON.stringify(answers.shift()),
    cancelEpisodeDownload: vi.fn(),
  };
  await downloads.downloadEpisode(anime, episode(1), 1080);
  expect(start).toHaveBeenCalledWith("l1080", [...files][0], "One Piece · Episode 1");
  expect(invoke).not.toHaveBeenCalledWith("episode_download", expect.anything());
  expect(await downloads.downloadedEpisode(episode(1).url)).toBeTruthy();
});
