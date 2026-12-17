import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getCurrentAccountId } from "./accounts";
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
let save: (id: string, progress: (value: { received: number; total: number | null }) => void) => Promise<{ size: number; kind: "mp4" | "stream" }>;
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
  save = async (id) => {
    files.add(id);
    return { size: 42, kind: "mp4" };
  };
  invoke.mockReset().mockImplementation(async (command: string, args: Record<string, never>) => {
    switch (command) {
      case "episode_download_options":
        return [{ res: 1080, size: 200, link: "l1080" }, { res: 720, size: 100, link: "l720" }];
      case "episode_download":
        return download(args.id, (received) => (args.onProgress as { onmessage(value: number): void }).onmessage(received));
      case "episode_save":
        return save(args.id, (value) => (args.onProgress as { onmessage(value: unknown): void }).onmessage(value));
      case "episode_save_cancel":
        return undefined;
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

it("offers the providers that give a file or a stream", () => {
  for (const url of [episode(1).url, AKWAM, "https://topcineema.co/a/", "https://myseed.tv/a/", "https://wyn.ahwaktv.net/watch.php?vid=abcd1", "https://qesset.net/clarus/a/"]) {
    expect(downloads.canDownloadEpisode(url), url).toBe(true);
  }
  expect(downloads.canDownloadEpisode("https://cno.to/tv/1396/1/1")).toBe(false);
  expect(downloads.canDownloadEpisode("https://akwam.com.co/episode/1/a")).toBe(false);
});

const AKWAM = "https://akwam.ss/episode/7/a/b";
const series: Anime = { ...anime, name: "Series", url: "https://akwam.ss/series/3/series-name", episodes: [] };
const akwamEpisode: Episode = { number: 1, name: "Episode 1", url: AKWAM };

it("keeps a stream through Rust, and plays it with its playlist after a restart", async () => {
  save = async (id, progress) => {
    progress({ received: 10, total: 40 });
    files.add(id);
    return { size: 42, kind: "stream" };
  };
  await downloads.downloadEpisode(series, akwamEpisode, 720);
  expect(invoke).toHaveBeenCalledWith("episode_save", expect.objectContaining({ url: AKWAM, provider: "akwam", res: 720 }));
  expect(invoke).not.toHaveBeenCalledWith("episode_download", expect.anything());
  await restart();
  const [file] = files;
  expect((await downloads.downloadedEpisode(AKWAM))?.sources).toEqual([expect.objectContaining({
    src: `https://episode.invalid/${file}/index.m3u8`, mime: "application/vnd.apple.mpegurl", providerId: "akwam", serverId: "downloads",
  })]);
  // The same title under its shorter address.
  expect((await downloads.downloadedAnime("https://akwam.ss/series/3"))?.name).toBe("Series");
});

it("keeps a file of unnamed quality", async () => {
  await downloads.downloadEpisode(series, akwamEpisode, 0);
  expect((await downloads.downloadedEpisode(AKWAM))?.sources[0]).toMatchObject({ label: "Original quality", res: null, mime: "video/mp4" });
});

it("stops a download from a server", async () => {
  let stop = () => {};
  save = (id) => new Promise((_, reject) => { stop = () => reject("The download was cancelled"); files.add(id); });
  const going = downloads.downloadEpisode(series, akwamEpisode, 720);
  await vi.waitFor(() => expect(files.size).toBe(1));
  const [file] = files;
  downloads.cancelEpisode(file);
  expect(invoke).toHaveBeenCalledWith("episode_save_cancel", { id: file });
  stop();
  await going;
  expect(await downloads.downloadedEpisode(AKWAM)).toBeNull();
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
  await downloads.removeEpisode({ key: `${getCurrentAccountId()}|${episode(1).url}`, file, anime, episode: episode(1), res: 720, size: 100, addedAt: 0 });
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

it("does not keep an episode cancelled just as it finished", async () => {
  save = async (id) => {
    files.add(id);
    downloads.cancelEpisode(id);
    return { size: 42, kind: "mp4" };
  };
  await downloads.downloadEpisode(series, akwamEpisode, 720);
  expect(files.size).toBe(0);
  expect(await downloads.downloadedEpisode(AKWAM)).toBeNull();
});

it("finds, shows and removes an episode kept before its site moved", async () => {
  const at = (host: string) => ({
    title: {
      ...anime, name: "Fringe", url: `https://${host}/series/fringe/`, image: `https://${host}/wp-content/uploads/a.jpg`, episodes: [],
    } as Anime,
    episode: { number: 1, name: "Episode 1", url: `https://${host}/fringe-1/` } as Episode,
  });
  const old = at("topcineema.com");
  const current = at("topcineema.co");
  const { episodeRecords } = await import("./profile-downloads");
  const accountId = getCurrentAccountId();
  files.add("kept");
  await episodeRecords("readwrite", (store) => store.put({
    key: `${accountId}|${old.episode.url}`, accountId, file: "kept", anime: old.title, episode: old.episode,
    res: 720, size: 42, kind: "mp4", cover: new Blob(["cover"]), addedAt: 1,
  }));
  await restart();

  for (const { title, episode: { url } } of [old, current]) {
    expect((await downloads.downloadedEpisode(url))?.sources).toHaveLength(1);
    expect((await downloads.downloadedAnime(title.url))?.episodes).toEqual([current.episode]);
    expect(await downloads.downloadedPoster(title.image)).not.toBeNull();
  }
  // Already kept, so it isn't downloaded a second time.
  await downloads.downloadEpisode(current.title, current.episode, 720);
  expect(invoke).not.toHaveBeenCalledWith("episode_save", expect.anything());

  // Loaded after the restart, so both use the same React.
  const { renderHook } = await import("@testing-library/react");
  const { result } = renderHook(() => downloads.useEpisodeDownloads());
  expect(result.current.saved).toHaveLength(1);
  await downloads.removeEpisode(result.current.saved[0]);
  await restart();
  expect(await downloads.downloadedEpisode(current.episode.url)).toBeNull();
});
