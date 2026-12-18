import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Anime } from "../lib/api";
import type { EpisodeDownloads } from "../lib/episode-downloads";
import { render, screen, userEvent } from "../test/test-utils";
import DownloadsScreen from "./DownloadsScreen";

const store = vi.hoisted(() => ({
  state: { saved: [], jobs: [], ready: true, error: null } as EpisodeDownloads,
  removeEpisode: vi.fn(async () => undefined),
  cancelEpisode: vi.fn(),
  downloadEpisode: vi.fn(async () => undefined),
}));
vi.mock("../lib/episode-downloads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/episode-downloads")>()),
  useEpisodeDownloads: () => store.state,
  removeEpisode: store.removeEpisode,
  cancelEpisode: store.cancelEpisode,
  downloadEpisode: store.downloadEpisode,
}));
vi.mock("../lib/music-downloads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/music-downloads")>()),
  useDownloads: () => ({ saved: [], jobs: [], ready: true, error: null }),
}));
vi.mock("../lib/music-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/music-library")>()),
  listLocalTracks: async () => [],
}));
vi.mock("../components/Img", () => ({ Img: () => null }));

const anime: Anime = { name: "One Piece", url: "https://anime3rb.com/titles/one-piece", image: "", description: "", genres: [], episodes: [] };
const episode = (number: number) => ({ number, name: `Episode ${number}`, url: `https://anime3rb.com/episode/one-piece/${number}` });
const MB = 1024 * 1024;
const saved = (number: number) => ({ key: `default|${number}`, file: `f${number}`, anime, episode: episode(number), res: 720, size: 100 * MB, addedAt: number });
const job = (number: number, more: object) => ({ file: `j${number}`, anime, episode: episode(number), res: 720, status: "downloading" as const, received: 0, total: null, ...more });

const show = () => {
  const actions = { onOpenMusic: vi.fn(), onBrowse: vi.fn(), onOpenEpisode: vi.fn() };
  render(<DownloadsScreen {...actions} />);
  return actions;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.clearAllMocks();
  store.state = { saved: [], jobs: [], ready: true, error: null };
});

it("lists kept episodes under their title, and plays and removes them", async () => {
  store.state = { ...store.state, saved: [saved(2), saved(1)] };
  const { onOpenEpisode } = show();
  expect(screen.getByRole("heading", { name: "One Piece" })).toBeTruthy();
  expect(screen.getByText("2 episodes · 200.0 MB", { selector: ".library-count" })).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^Play / }).map((button) => button.getAttribute("aria-label")))
    .toEqual(["Play One Piece · Episode 1", "Play One Piece · Episode 2"]);
  await userEvent.click(screen.getByRole("button", { name: "Play One Piece · Episode 2" }));
  expect(onOpenEpisode).toHaveBeenCalledWith(store.state.saved[0]);
  await userEvent.click(screen.getByRole("button", { name: "Remove One Piece · Episode 1" }));
  expect(store.removeEpisode).toHaveBeenCalledWith(store.state.saved[1]);
});

it("shows progress, the site's check and failures", async () => {
  store.state = {
    ...store.state,
    jobs: [
      job(1, { received: 50 * MB, total: 100 * MB }),
      job(2, { status: "checking" }),
      job(3, { status: "failed", error: "The download window was closed" }),
    ],
  };
  show();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  expect(screen.getByText(/Complete the site's check/)).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("The download window was closed");
  await userEvent.click(screen.getByRole("button", { name: "Cancel One Piece · Episode 1" }));
  expect(store.cancelEpisode).toHaveBeenCalledWith("j1");
  await userEvent.click(screen.getByRole("button", { name: "Try One Piece · Episode 3 again" }));
  expect(store.downloadEpisode).toHaveBeenCalledWith(anime, episode(3), 720);
});

it("says what can be kept when there is nothing yet", async () => {
  const { onBrowse } = show();
  await userEvent.click(await screen.findByRole("button", { name: "Browse anime" }));
  expect(onBrowse).toHaveBeenCalled();
});


it("does not remove a downloaded episode when confirmation is declined", async () => {
  store.state = { ...store.state, saved: [saved(1)] };
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  show();

  await userEvent.click(screen.getByRole("button", { name: "Remove One Piece · Episode 1" }));

  expect(confirm).toHaveBeenCalledWith("Remove One Piece · Episode 1 from this device?");
  expect(store.removeEpisode).not.toHaveBeenCalled();
});
