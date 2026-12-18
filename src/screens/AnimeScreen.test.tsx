import { beforeEach, expect, it, vi } from "vitest";
import type { Anime } from "../lib/api";
import { anime, animeMetadata, fillerClassifications, readProgress } from "../lib/api";
import { act, render, screen, userEvent, waitFor } from "../test/test-utils";
import AnimeScreen from "./AnimeScreen";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    anime: vi.fn(),
    animeMetadata: vi.fn(),
    fillerClassifications: vi.fn(),
    readProgress: vi.fn(),
  };
});

vi.mock("../components/Img", () => ({
  Img: ({ alt = "" }: { alt?: string }) => <img alt={alt} />,
}));

vi.mock("../components/anime/EpisodeCard", () => ({
  default: ({ item, onPlay }: {
    item: { number: number; seasonNumber?: number | null };
    onPlay: (number: number, seasonNumber?: number) => void;
  }) => (
    <button
      type="button"
      onClick={() => item.seasonNumber == null
        ? onPlay(item.number)
        : onPlay(item.number, item.seasonNumber)}
    >
      Episode {item.number}
    </button>
  ),
}));

const mockAnime = vi.mocked(anime);
const mockAnimeMetadata = vi.mocked(animeMetadata);
const mockFillerClassifications = vi.mocked(fillerClassifications);
const mockReadProgress = vi.mocked(readProgress);
const animeUrl = "https://anime3rb.com/titles/example";

function createAnime(count = 3, url = animeUrl, name = "Example Anime"): Anime {
  return {
    provider: "anime3rb",
    kind: "series",
    name,
    url,
    image: "https://images.example.test/poster.webp",
    description: "A test description.",
    genres: ["Action"],
    episodes: Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      name: `Episode ${index + 1}`,
      url: `${url}/episode/${index + 1}`,
    })),
  };
}

beforeEach(() => {
  mockAnime.mockResolvedValue(createAnime());
  mockAnimeMetadata.mockResolvedValue(null);
  mockFillerClassifications.mockResolvedValue({});
  mockReadProgress.mockReturnValue([]);
});

it("keeps the loading state, then renders anime details and selects an episode", async () => {
  let resolveAnime!: (anime: Anime) => void;
  mockAnime.mockReturnValue(new Promise((resolve) => {
    resolveAnime = resolve;
  }));

  const onSelectEpisode = vi.fn();
  render(<AnimeScreen url={animeUrl} onSelectEpisode={onSelectEpisode} />);

  expect(screen.getByRole("status", { name: "Loading anime details" })).toBeTruthy();

  resolveAnime(createAnime());
  expect(await screen.findByRole("heading", { name: "Example Anime" })).toBeTruthy();
  expect(await screen.findByRole("img", { name: "Poster for Example Anime" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Episode 2" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(2);
});

it("renders a movie as standalone media without an episode list", async () => {
  mockAnime.mockResolvedValue({
    ...createAnime(0, "https://anime3rb.com/titles/movie-example", "Movie Example"),
    id: "anime3rb:movie-example",
    provider: "anime3rb",
    kind: "movie",
    title: "Movie Example",
    playbackItem: {
      id: "anime3rb:movie-example:movie",
      workId: "anime3rb:movie-example",
      number: 1,
      title: "Movie Example",
      url: "https://anime3rb.com/episode/movie-example/1",
    },
  });
  const onSelectMovie = vi.fn();

  render(
    <AnimeScreen
      url="https://anime3rb.com/titles/movie-example"
      onSelectEpisode={vi.fn()}
      onSelectMovie={onSelectMovie}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Movie Example" })).toBeTruthy();
  expect(mockFillerClassifications).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Play movie" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Episodes" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Play episode/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Play movie" }));
  expect(onSelectMovie).toHaveBeenCalledWith("anime3rb:movie-example");
});

it("switches a series season and preserves duplicate episode numbers when selecting playback", async () => {
  const seriesUrl = "https://anime3rb.com/titles/series-example";
  const firstSeasonEpisode = {
    id: "anime3rb:series-example:episode:1:1",
    number: 1,
    seasonNumber: 1,
    name: "Episode 1",
    url: seriesUrl + "/episode/season-1-1",
  };
  const secondSeasonEpisode = {
    id: "anime3rb:series-example:episode:2:1",
    number: 1,
    seasonNumber: 2,
    name: "Episode 1",
    url: seriesUrl + "/episode/season-2-1",
  };
  const onSelectEpisode = vi.fn();
  mockAnime.mockResolvedValue({
    ...createAnime(0, seriesUrl, "Series Example"),
    id: "anime3rb:series-example",
    provider: "anime3rb",
    kind: "series",
    title: "Series Example",
    episodes: [firstSeasonEpisode, secondSeasonEpisode],
    seasons: [
      { id: "anime3rb:series-example:season:1", number: 1, title: "Season 1", episodes: [firstSeasonEpisode] },
      { id: "anime3rb:series-example:season:2", number: 2, title: "Season 2", episodes: [secondSeasonEpisode] },
    ],
  });

  render(<AnimeScreen url={seriesUrl} onSelectEpisode={onSelectEpisode} />);

  expect(await screen.findByText("2 seasons")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Episode 1" })).toBeTruthy();

  await userEvent.click(screen.getByRole("combobox", { name: "Select season" }));
  await userEvent.click(screen.getByRole("option", { name: "Season 2" }));
  expect(screen.getByRole("button", { name: "Episode 1" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Episode 1" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(1, 2);
});

it("restores the season selected by the anime route", async () => {
  const seriesUrl = "https://anime3rb.com/titles/season-route-example";
  const firstEpisode = { number: 1, seasonNumber: 1, name: "Episode 1", url: seriesUrl + "/episode/1" };
  const secondEpisode = { number: 1, seasonNumber: 2, name: "Episode 1", url: seriesUrl + "/episode/2" };
  mockAnime.mockResolvedValue({
    ...createAnime(0, seriesUrl, "Season Route Example"),
    kind: "series",
    episodes: [firstEpisode, secondEpisode],
    seasons: [
      { id: "season-1", number: 1, title: "Season 1", episodes: [firstEpisode] },
      { id: "season-2", number: 2, title: "Season 2", episodes: [secondEpisode] },
    ],
  });
  const onSelectEpisode = vi.fn();

  render(<AnimeScreen url={seriesUrl} seasonNumber={2} onSelectEpisode={onSelectEpisode} />);

  expect(await screen.findByText("2 seasons")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Select season" })).toHaveProperty("value", "season-2");
  await userEvent.click(screen.getByRole("button", { name: "Episode 1" }));
  expect(onSelectEpisode).toHaveBeenCalledWith(1, 2);
});

it("renders verified metadata while keeping the existing anime details and episodes", async () => {
  mockAnimeMetadata.mockResolvedValue({
    year: 2024,
    season: "fall",
    studio: null,
    status: "finished",
    score: 83.26,
    provider: "kitsu",
    providerId: "123",
  });

  render(<AnimeScreen url={animeUrl} onSelectEpisode={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "Example Anime" })).toBeTruthy();
  expect(await screen.findByLabelText("Additional anime metadata")).toBeTruthy();
  expect(screen.getByText("2024")).toBeTruthy();
  expect(screen.getByText("Fall")).toBeTruthy();
  expect(screen.getByText("Finished")).toBeTruthy();
  expect(screen.getByText("8.3 / 10")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Source: Kitsu" }).getAttribute("href")).toBe("https://kitsu.io/anime/123");
  expect(screen.getByText("A test description.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Episode 1" })).toBeTruthy();
});

it("omits absent metadata fields instead of rendering empty labels", async () => {
  mockAnimeMetadata.mockResolvedValue({
    year: null,
    season: null,
    studio: null,
    status: "current",
    score: null,
    provider: "kitsu",
    providerId: "123",
  });

  render(<AnimeScreen url={animeUrl} onSelectEpisode={vi.fn()} />);

  expect(await screen.findByText("Currently Airing")).toBeTruthy();
  expect(screen.queryByText("Year")).toBeNull();
  expect(screen.queryByText("Season")).toBeNull();
  expect(screen.queryByText("Studio")).toBeNull();
  expect(screen.queryByText("Score")).toBeNull();
});

it("keeps anime details available when metadata enrichment fails", async () => {
  mockAnimeMetadata.mockRejectedValueOnce(new Error("Metadata provider unavailable"));

  render(<AnimeScreen url={animeUrl} onSelectEpisode={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "Example Anime" })).toBeTruthy();
  expect(screen.getByText("A test description.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Episode 1" })).toBeTruthy();
  expect(screen.queryByLabelText("Additional anime metadata")).toBeNull();
});

it("ignores a stale anime response after switching to another title", async () => {
  const nextUrl = "https://anime3rb.com/titles/second";
  const pending = new Map<string, (data: Anime) => void>();
  mockAnime.mockImplementation((url) => new Promise((resolve) => pending.set(url, resolve)));

  const onSelectEpisode = vi.fn();
  const { rerender } = render(<AnimeScreen url={animeUrl} onSelectEpisode={onSelectEpisode} />);

  await waitFor(() => expect(pending.has(animeUrl)).toBe(true));
  rerender(<AnimeScreen url={nextUrl} onSelectEpisode={onSelectEpisode} />);
  await waitFor(() => expect(pending.has(nextUrl)).toBe(true));

  await act(async () => {
    pending.get(nextUrl)?.(createAnime(3, nextUrl, "Second Anime"));
  });
  expect(await screen.findByRole("heading", { name: "Second Anime" })).toBeTruthy();

  await act(async () => {
    pending.get(animeUrl)?.(createAnime(3, animeUrl, "First Anime"));
  });

  expect(screen.getByRole("heading", { name: "Second Anime" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "First Anime" })).toBeNull();
  expect(mockFillerClassifications).toHaveBeenCalledTimes(1);
  expect(mockFillerClassifications).toHaveBeenCalledWith(nextUrl, "Second Anime");
});

it("paginates episode results and disables navigation at both boundaries", async () => {
  mockAnime.mockResolvedValue(createAnime(26));
  render(<AnimeScreen url={animeUrl} onSelectEpisode={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "Example Anime" })).toBeTruthy();
  expect(screen.getByLabelText("Episodes 1 to 25 of 26")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous episodes" }).hasAttribute("disabled")).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: "Next episodes" }));
  expect(screen.getByLabelText("Episodes 26 to 26 of 26")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next episodes" }).hasAttribute("disabled")).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: "Previous episodes" }));
  expect(screen.getByLabelText("Episodes 1 to 25 of 26")).toBeTruthy();

  const search = screen.getByRole("searchbox", { name: "Search episodes by number or title" });
  await userEvent.type(search, "26");
  expect(screen.getByRole("button", { name: "Episode 26" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Episode 1" })).toBeNull();
});

it("preserves the empty result state and offers retry after a loading error", async () => {
  mockAnime
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce(createAnime(0));

  render(<AnimeScreen url={animeUrl} onSelectEpisode={vi.fn()} />);

  expect(await screen.findByText("Network unavailable")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByText("No episodes found")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Play episode 1" }).hasAttribute("disabled")).toBe(true);
});

it("renders provider-related anime and opens the selected title", async () => {
  const related = {
    name: "Related Anime",
    url: "https://anime3rb.com/titles/related",
    image: "https://images.example.test/related.webp",
  };
  mockAnime.mockResolvedValue({ ...createAnime(), related: [related] });
  const onSelectRelatedAnime = vi.fn();

  render(
    <AnimeScreen
      url={animeUrl}
      onSelectEpisode={vi.fn()}
      onSelectRelatedAnime={onSelectRelatedAnime}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Related anime" })).toBeTruthy();
  expect(screen.queryByText(/Suggestions from Anime3rb/)).toBeNull();
  await userEvent.click(await screen.findByRole("button", { name: "Related Anime" }));
  expect(onSelectRelatedAnime).toHaveBeenCalledWith(related.url);
});

it("shows a useful empty state when no verified related titles are available", async () => {
  mockAnime.mockResolvedValue({ ...createAnime(), related: [] });

  render(
    <AnimeScreen
      url={animeUrl}
      onSelectEpisode={vi.fn()}
      onSelectRelatedAnime={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "No related anime available" })).toBeTruthy();
  expect(screen.getByText(/did not provide verified suggestions/)).toBeTruthy();
});
