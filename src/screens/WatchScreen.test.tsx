import { beforeEach, expect, it, vi } from "vitest";
import type { Anime, Episode } from "../lib/api";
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

vi.mock("../components/EpisodeCard", () => ({
  default: ({ item, current, onPlay }: {
    item: { number: number };
    current: boolean;
    onPlay: (number: number) => void;
  }) => (
    <button type="button" className={current ? "is-current" : ""} onClick={() => onPlay(item.number)}>
      Episode {item.number}
    </button>
  ),
  episodeTitle: (name: string, number: number) => name || `Episode ${number}`,
}));

vi.mock("../components/Player", async () => {
  const React = await import("react");
  return {
    default: ({ url, next, onNext }: {
      url: string;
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
  await userEvent.click(screen.getByRole("button", { name: "Player next" }));
  expect(onSelectEpisode).toHaveBeenCalledTimes(2);
  expect(onSelectEpisode).toHaveBeenLastCalledWith(2);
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
