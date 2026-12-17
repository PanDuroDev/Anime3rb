import { fireEvent } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EpisodeDownloads } from "../../lib/episode-downloads";
import { render, screen, userEvent } from "../../test/test-utils";
import { readPersonalLibrary } from "../../lib/personal-library";
import { CardGrid, Rail } from "./Catalog";

const store = vi.hoisted(() => ({
  state: { saved: [], jobs: [], ready: true, error: null } as EpisodeDownloads,
  options: vi.fn(),
  anime: vi.fn(),
  download: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
}));
vi.mock("../../lib/episode-downloads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/episode-downloads")>()),
  useEpisodeDownloads: () => store.state,
  episodeDownloadOptions: store.options,
  downloadEpisode: store.download,
  removeEpisode: store.remove,
}));
vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  anime: store.anime,
}));
vi.mock("../Img", () => ({ Img: () => null }));

const url = "https://anime3rb.com/episode/naruto/2";
const episode = { number: 2, name: "My Name is Konohamaru!", url };
const anime = { name: "Naruto", url: "https://anime3rb.com/titles/naruto", image: "", description: "", genres: [], episodes: [episode] };
const entry = { file: "f", anime, episode, res: 480, addedAt: 1 };

async function openMenu(cardUrl = url) {
  render(<CardGrid items={[{ name: "Naruto", url: cardUrl, image: "", episode: 2 }]} open={vi.fn()} />);
  fireEvent.contextMenu((await screen.findByText("Naruto")).closest("button")!);
}

beforeEach(() => {
  vi.clearAllMocks();
  store.state = { saved: [], jobs: [], ready: true, error: null };
  store.anime.mockResolvedValue(anime);
  store.options.mockResolvedValue([{ res: 720, size: 100 * 1024 * 1024, link: "a" }, { res: 480, size: 0, link: "b" }]);
});

it("downloads an episode card in the chosen quality, with its title's details", async () => {
  await openMenu();
  await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "720p · 100.0 MB" }));
  expect(store.anime).toHaveBeenCalledWith("https://anime3rb.com/titles/naruto");
  expect(store.download).toHaveBeenCalledWith(anime, episode, 720);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("says why the qualities can't be shown", async () => {
  store.options.mockRejectedValue("No free download for this episode.");
  await openMenu();
  await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
  expect(await screen.findByText("No free download for this episode.")).toBeTruthy();
});

it("removes a kept episode, and offers nothing while one downloads", async () => {
  store.state = { ...store.state, saved: [{ ...entry, key: "default|episode", size: 1 }] };
  await openMenu();
  expect(screen.queryByRole("menuitem", { name: "Download" })).toBeNull();
  await userEvent.click(screen.getByRole("menuitem", { name: "Remove download" }));
  expect(store.remove).toHaveBeenCalledWith(store.state.saved[0]);
  store.state = { ...store.state, saved: [], jobs: [{ ...entry, status: "downloading", received: 1, total: 2 }] };
  fireEvent.contextMenu(screen.getByText("Naruto").closest("button")!);
  expect(screen.queryByRole("menuitem", { name: /download/i })).toBeNull();
});

it("leaves titles and other providers without a download", async () => {
  await openMenu("https://anime3rb.com/titles/naruto");
  expect(screen.getByRole("menuitem", { name: "Add to Favorites" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Download" })).toBeNull();
});

it("downloads another provider's episode from Continue watching, with the title it was watched from", async () => {
  const watch = "https://topcineema.co/naruto-episode-2/";
  const title = "https://topcineema.co/series/naruto/";
  const kept = { number: 2, name: "Episode 2", url: watch };
  store.anime.mockResolvedValue({ ...anime, url: title, episodes: [kept] });
  const seen = { url: watch, mediaUrl: title, name: "", anime: "Naruto", image: "", time: 1, duration: 9, at: 1 };
  render(<Rail title="Continue watching" items={[{ name: "Naruto", url: watch, image: "", episode: 2 }]} open={vi.fn()} progress={new Map([[watch, seen]])} />);
  fireEvent.contextMenu((await screen.findByText("Naruto")).closest("button")!);
  await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "480p" }));
  expect(store.anime).toHaveBeenCalledWith(title);
  expect(store.download).toHaveBeenCalledWith(expect.objectContaining({ url: title }), kept, 480);
});

it("gives Continue watching the same menu, and saves the title instead of the episode", async () => {
  const card = { name: "Naruto", url, image: "", episode: 2, providerId: "anime3rb", mediaId: "anime3rb:naruto" };
  render(<Rail title="Continue watching" items={[card]} open={vi.fn()} progress={new Map()} />);
  const button = (await screen.findByText("Naruto")).closest("button")!;
  expect(screen.queryByRole("button", { name: "Add to Watchlist" })).toBeNull();
  fireEvent.contextMenu(button);
  await userEvent.click(screen.getByRole("menuitem", { name: "Add to Favorites" }));
  fireEvent.contextMenu(button);
  await userEvent.click(screen.getByRole("menuitem", { name: "Add to Watchlist" }));
  expect(readPersonalLibrary()).toMatchObject([{ url: "https://anime3rb.com/titles/naruto", lists: ["favorites", "watchlist"] }]);
  fireEvent.contextMenu(button);
  expect(screen.getByRole("menuitem", { name: "Remove from Watchlist" })).toBeTruthy();
  await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "480p" }));
  expect(store.download).toHaveBeenCalledWith(anime, episode, 480);
});
