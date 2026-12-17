import { beforeEach, expect, it, vi } from "vitest";
import type { Anime, Episode } from "../lib/api";
import { openUrl } from "@tauri-apps/plugin-opener";
import { anime, fillerClassifications, readProgress } from "../lib/api";
import { render, screen, userEvent } from "../test/test-utils";
import WatchScreen from "./WatchScreen";

const playerLifecycle = vi.hoisted(() => ({
  mount: vi.fn(),
  unmount: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    anime: vi.fn(),
    fillerClassifications: vi.fn(),
    readProgress: vi.fn(),
  };
});

vi.mock("../components/anime/EpisodeCard", () => ({
  default: ({ item, current, onPlay }: {
    item: { number: number; seasonNumber?: number | null };
    current: boolean;
    onPlay: (number: number, seasonNumber?: number) => void;
  }) => (
    <button
      type="button"
      className={current ? "is-current" : ""}
      onClick={() => item.seasonNumber == null
        ? onPlay(item.number)
        : onPlay(item.number, item.seasonNumber)}
    >
      Episode {item.number}
    </button>
  ),
  episodeTitle: (name: string, number: number) => name || `Episode ${number}`,
}));

vi.mock("../components/player/Player", async () => {
  const React = await import("react");
  return {
    default: ({ url, next, onNext, onExternalPage }: {
      url: string;
      onExternalPage?: (page: { name: string; url: string } | null) => void;
      next?: Episode;
      onNext: (item: Episode) => void;
    }) => {
      React.useEffect(() => {
        playerLifecycle.mount(url);
        return () => playerLifecycle.unmount();
      }, []);
      return (
        <div data-testid="player" data-url={url} data-next-episode={next?.number ?? ""}>
          <button type="button" onClick={() => next && onNext(next)}>Player next</button>
          <button type="button" onClick={() => onExternalPage?.({ name: "Dailymotion", url: "https://www.dailymotion.com/video/x7ns12d" })}>Found a copy</button>
          <button type="button" onClick={() => onExternalPage?.(null)}>No copy</button>
        </div>
      );
    },
  };
});

const mockAnime = vi.mocked(anime);
const mockFillerClassifications = vi.mocked(fillerClassifications);
const mockReadProgress = vi.mocked(readProgress);
const animeUrl = "https://anime3rb.com/titles/example";

function createAnime(): Anime {
  return {
    name: "Example Anime",
    url: animeUrl,
    image: "https://images.example.test/poster.webp",
    description: "A test description.",
    genres: ["Action"],
    episodes: [1, 2, 3].map((number) => ({
      number,
      name: `Episode ${number}`,
      url: `${animeUrl}/episode/${number}`,
    })),
  };
}

beforeEach(() => {
  mockAnime.mockResolvedValue(createAnime());
  mockFillerClassifications.mockResolvedValue({});
  mockReadProgress.mockReturnValue([]);
  playerLifecycle.mount.mockClear();
  playerLifecycle.unmount.mockClear();
});

it("links to an episode's copy on another site only while it has one", async () => {
  render(<WatchScreen url={animeUrl} episodeNumber={1} onBack={vi.fn()} />);
  await screen.findByRole("heading", { name: "Episode 1" });
  expect(screen.queryByRole("button", { name: /^Watch on/ })).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Found a copy" }));
  await userEvent.click(screen.getByRole("button", { name: "Watch on Dailymotion" }));
  expect(openUrl).toHaveBeenCalledWith("https://www.dailymotion.com/video/x7ns12d");

  await userEvent.click(screen.getByRole("button", { name: "No copy" }));
  expect(screen.queryByRole("button", { name: /^Watch on/ })).toBeNull();
});

it("keeps Player mounted while changing episodes and cleans it up when Watch unmounts", async () => {
  const onSelectEpisode = vi.fn();
  const onBack = vi.fn();
  const props = {
    url: animeUrl,
    onSelectEpisode,
    onBack,
  };
  const { rerender, unmount } = render(<WatchScreen {...props} episodeNumber={1} />);

  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(false);
  expect(screen.getByTestId("player").getAttribute("data-next-episode")).toBe("2");

  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(2);
  expect(onSelectEpisode.mock.calls[0]).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Player next" }));
  expect(onSelectEpisode).toHaveBeenCalledTimes(2);
  expect(onSelectEpisode).toHaveBeenLastCalledWith(2);
  expect(onSelectEpisode.mock.calls[1]).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Back to anime" }));
  expect(onBack).toHaveBeenCalledTimes(1);

  rerender(<WatchScreen {...props} episodeNumber={2} />);
  expect(await screen.findByRole("heading", { name: "Episode 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(false);
  expect(screen.getByTestId("player").getAttribute("data-url")).toBe(createAnime().episodes[1].url);
  expect(playerLifecycle.mount).toHaveBeenCalledTimes(1);
  expect(playerLifecycle.unmount).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(onSelectEpisode).toHaveBeenLastCalledWith(1);

  rerender(<WatchScreen {...props} episodeNumber={3} />);
  expect(await screen.findByRole("heading", { name: "Episode 3" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);

  unmount();
  expect(playerLifecycle.unmount).toHaveBeenCalledTimes(1);
});

it("plays a movie by media identity without an Episode 1 heading or episode sidebar", async () => {
  const movieUrl = "https://anime3rb.com/titles/movie-example";
  mockAnime.mockResolvedValue({
    ...createAnime(),
    id: "anime3rb:movie-example",
    provider: "anime3rb",
    kind: "movie",
    title: "Movie Example",
    name: "Movie Example",
    url: movieUrl,
    episodes: [],
    playbackItem: {
      id: "anime3rb:movie-example:movie",
      workId: "anime3rb:movie-example",
      number: 1,
      title: "Movie Example",
      url: "https://anime3rb.com/episode/movie-example/1",
    },
  });

  render(
    <WatchScreen
      url={movieUrl}
      mediaId="anime3rb:movie-example"
      onBack={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Movie Example" })).toBeTruthy();
  expect(screen.getByTestId("player").getAttribute("data-url")).toBe(
    "https://anime3rb.com/episode/movie-example/1",
  );
  expect(screen.queryByRole("heading", { name: "Episode 1" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Episodes" })).toBeNull();
});

it("resolves duplicate episode numbers inside the requested season", async () => {
  const seriesUrl = "https://anime3rb.com/titles/series-example";
  const seasonOneEpisode = {
    id: "anime3rb:series-example:episode:1:1",
    number: 1,
    seasonNumber: 1,
    seasonId: "anime3rb:series-example:season:1",
    name: "Season 1 Episode 1",
    url: seriesUrl + "/episode/season-1-1",
  };
  const seasonTwoEpisode = {
    id: "anime3rb:series-example:episode:2:1",
    number: 1,
    seasonNumber: 2,
    seasonId: "anime3rb:series-example:season:2",
    name: "Season 2 Episode 1",
    url: seriesUrl + "/episode/season-2-1",
  };
  const seasonTwoNext = {
    id: "anime3rb:series-example:episode:2:2",
    number: 2,
    seasonNumber: 2,
    seasonId: "anime3rb:series-example:season:2",
    name: "Season 2 Episode 2",
    url: seriesUrl + "/episode/season-2-2",
  };
  mockAnime.mockResolvedValue({
    ...createAnime(),
    id: "anime3rb:series-example",
    provider: "anime3rb",
    kind: "series",
    name: "Series Example",
    title: "Series Example",
    url: seriesUrl,
    episodes: [seasonOneEpisode, seasonTwoEpisode, seasonTwoNext],
    seasons: [
      { id: "anime3rb:series-example:season:1", number: 1, title: "Season 1", episodes: [seasonOneEpisode] },
      { id: "anime3rb:series-example:season:2", number: 2, title: "Season 2", episodes: [seasonTwoEpisode, seasonTwoNext] },
    ],
  });
  const onSelectEpisode = vi.fn();

  render(
    <WatchScreen
      url={seriesUrl}
      episodeNumber={1}
      seasonNumber={2}
      onSelectEpisode={onSelectEpisode}
      onBack={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(screen.getByTestId("player").getAttribute("data-url")).toBe(seasonTwoEpisode.url);
  expect(screen.getByTestId("player").getAttribute("data-next-episode")).toBe("2");

  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(2, 2);
  await userEvent.click(screen.getByRole("button", { name: "Player next" }));
  expect(onSelectEpisode).toHaveBeenLastCalledWith(2, 2);
});

it("advances from the last episode of one season to the first episode of the next", async () => {
  const seriesUrl = "https://anime3rb.com/titles/series-example";
  const lastSeasonOneEpisode = {
    id: "anime3rb:series-example:episode:1:12",
    number: 12,
    seasonNumber: 1,
    name: "Season 1 Episode 12",
    url: seriesUrl + "/episode/season-1-12",
  };
  const firstSeasonTwoEpisode = {
    id: "anime3rb:series-example:episode:2:1",
    number: 1,
    seasonNumber: 2,
    name: "Season 2 Episode 1",
    url: seriesUrl + "/episode/season-2-1",
  };
  mockAnime.mockResolvedValue({
    ...createAnime(),
    id: "anime3rb:series-example",
    provider: "anime3rb",
    kind: "series",
    name: "Series Example",
    title: "Series Example",
    url: seriesUrl,
    episodes: [lastSeasonOneEpisode, firstSeasonTwoEpisode],
    seasons: [
      { id: "anime3rb:series-example:season:1", number: 1, title: "Season 1", episodes: [lastSeasonOneEpisode] },
      { id: "anime3rb:series-example:season:2", number: 2, title: "Season 2", episodes: [firstSeasonTwoEpisode] },
    ],
  });
  const onSelectEpisode = vi.fn();

  render(
    <WatchScreen
      url={seriesUrl}
      episodeNumber={12}
      seasonNumber={1}
      onSelectEpisode={onSelectEpisode}
      onBack={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Episode 12" })).toBeTruthy();
  expect(screen.getByTestId("player").getAttribute("data-next-episode")).toBe("1");
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(1, 2);
});

it("keeps Watch loading and error recovery states intact", async () => {
  mockAnime
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce(createAnime());

  render(<WatchScreen
    url={animeUrl}
    episodeNumber={1}
    onSelectEpisode={vi.fn()}
    onBack={vi.fn()}
  />);

  expect(await screen.findByText("Network unavailable")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
});

it("returns a clear empty state for an episode outside the catalog", async () => {
  render(<WatchScreen
    url={animeUrl}
    episodeNumber={99}
    onSelectEpisode={vi.fn()}
    onBack={vi.fn()}
  />);

  expect(await screen.findByText("Episode not found.")).toBeTruthy();
});

it("shows the episode list ten at a time, opening on the page of the current episode", async () => {
  mockAnime.mockResolvedValue({
    ...createAnime(),
    episodes: Array.from({ length: 23 }, (_, index) => ({
      number: index + 1,
      name: `Episode ${index + 1}`,
      url: `${animeUrl}/episode/${index + 1}`,
    })),
  });
  render(<WatchScreen url={animeUrl} episodeNumber={14} onSelectEpisode={vi.fn()} onBack={vi.fn()} />);

  const list = await screen.findByRole("group", { name: "Episodes for Example Anime" });
  const shown = () => Array.from(list.querySelectorAll("button")).map((button) => button.textContent);
  expect(shown()).toEqual(Array.from({ length: 10 }, (_, index) => `Episode ${index + 11}`));
  expect(screen.getByLabelText("Page 2 of 3")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Next episodes" }));
  expect(shown()).toEqual(["Episode 21", "Episode 22", "Episode 23"]);
  expect(screen.getByRole("button", { name: "Next episodes" }).hasAttribute("disabled")).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: "Previous episodes" }));
  await userEvent.click(screen.getByRole("button", { name: "Previous episodes" }));
  expect(shown()[0]).toBe("Episode 1");
  expect(screen.getByRole("button", { name: "Previous episodes" }).hasAttribute("disabled")).toBe(true);
});
