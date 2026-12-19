import { beforeEach, expect, it, vi } from "vitest";
import type { BrowseResult, Card, Home, Progress } from "../lib/api";
import HomeScreen from "./HomeScreen";
import SearchScreen from "./SearchScreen";
import BrowseScreen from "./BrowseScreen";
import { act, render, screen, userEvent, waitFor } from "../test/test-utils";

const api = vi.hoisted(() => ({
  home: vi.fn(),
  search: vi.fn(),
  loadProviderRegistry: vi.fn(),
  browse: vi.fn(),
  browseFilters: vi.fn(),
  readProgress: vi.fn(),
  removeProgress: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    home: api.home,
    search: api.search,
    loadProviderRegistry: api.loadProviderRegistry,
    browse: api.browse,
    browseFilters: api.browseFilters,
    readProgress: api.readProgress,
    removeProgress: api.removeProgress,
  };
});

vi.mock("../components/Img", () => ({
  Img: ({ src }: { src?: string }) => <span data-testid="catalog-poster" aria-hidden="true">{src}</span>,
}));

const homeCard: Card = {
  name: "Latest Anime",
  url: "https://anime3rb.com/titles/latest-anime",
  image: "latest.webp",
};
const homeFixture: Home = {
  rails: [{ title: "Latest Episodes", items: [homeCard] }],
};
const savedProgress: Progress = {
  url: "https://anime3rb.com/episode/continue-series/3",
  name: "Episode 3",
  anime: "Continue Series",
  image: "continue.webp",
  time: 120,
  duration: 1200,
  at: 3,
};

const emptyBrowseResult = (): BrowseResult => ({
  items: [],
  sortOptions: [],
  selectedSort: null,
  ascending: null,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

beforeEach(() => {
  api.home.mockReset();
  api.search.mockReset();
  // No registry: search falls back to the provider chosen in Settings.
  api.loadProviderRegistry.mockReset();
  api.loadProviderRegistry.mockResolvedValue([]);
  api.browse.mockReset();
  api.browseFilters.mockReset();
  api.browseFilters.mockResolvedValue({
    genres: [{ value: "action", label: "Action" }, { value: "comedy", label: "Comedy" }],
    types: [{ value: "tv", label: "TV" }, { value: "movie", label: "Movie" }],
  });
  api.readProgress.mockReset();
  api.removeProgress.mockReset();
  api.readProgress.mockReturnValue([]);
});

it("Home keeps its loading state, Continue watching rail, and navigation callbacks", async () => {
  let resolveHome!: (value: Home) => void;
  api.home.mockReturnValue(new Promise<Home>((resolve) => {
    resolveHome = resolve;
  }));
  api.readProgress.mockReturnValue([savedProgress]);
  const open = vi.fn();
  const resume = vi.fn();

  render(<HomeScreen open={open} resume={resume} />);

  expect(screen.getByRole("status", { name: "Loading home page" })).toBeTruthy();
  await waitFor(() => expect(api.home).toHaveBeenCalledTimes(1));
  await act(async () => resolveHome(homeFixture));

  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: /EP 3.*Continue Series/ }));
  expect(resume).toHaveBeenCalledWith("https://anime3rb.com/titles/continue-series", 3);

  await userEvent.setup().click(screen.getByRole("button", { name: "Latest Anime" }));
  expect(open).toHaveBeenCalledWith(homeCard.url);
});

it("Home can retry a failed catalog request without hiding local Continue watching", async () => {
  api.home.mockRejectedValueOnce(new Error("Home unavailable")).mockResolvedValue(homeFixture);
  api.readProgress.mockReturnValue([savedProgress]);

  render(<HomeScreen open={vi.fn()} resume={vi.fn()} />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("Continue Series")).toBeTruthy();

  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(api.home).toHaveBeenCalledTimes(2);
});

it("Search renders results and forwards title selection to its navigation callback", async () => {
  const searchCard: Card = {
    name: "Search Fixture",
    url: "https://anime3rb.com/titles/search-fixture",
    image: "search.webp",
  };
  api.search.mockResolvedValue([searchCard]);
  const open = vi.fn();

  render(<SearchScreen query="fixture" open={open} />);

  expect(await screen.findByRole("heading", { name: /Results for/ })).toBeTruthy();
  expect(await screen.findByText("Search Fixture")).toBeTruthy();
  expect(await screen.findByText("1 result found for fixture.")).toBeTruthy();
  expect(api.search).toHaveBeenCalledWith("fixture", "anime3rb");

  await userEvent.setup().click(screen.getByRole("button", { name: "Search Fixture" }));
  expect(open).toHaveBeenCalledWith(searchCard.url);
});

it("Search names a provider picked in the search field and searches it", async () => {
  api.search.mockResolvedValue([]);
  render(<SearchScreen query="naruto" provider="akwam" open={vi.fn()} />);
  expect((await screen.findByRole("heading", { name: /Results for/ })).textContent).toBe("Results for “naruto” on Akwam");
  await waitFor(() => expect(api.search).toHaveBeenCalledWith("naruto", "akwam"));
});

it("Search exposes errors, retries the same query, and renders the empty state", async () => {
  api.search.mockRejectedValueOnce(new Error("Search unavailable")).mockResolvedValue([]);

  render(<SearchScreen query="missing" open={vi.fn()} />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByRole("heading", { name: "No results found" })).toBeTruthy();
  expect(await screen.findByText("0 results found for missing.")).toBeTruthy();
  expect(api.search).toHaveBeenCalledTimes(2);
  expect(api.search).toHaveBeenLastCalledWith("missing", "anime3rb");
});

it("Browse forwards card selection and page navigation while preserving the active page", async () => {
  const browseCard: Card = {
    name: "Browse Fixture",
    url: "https://anime3rb.com/titles/browse-fixture",
    image: "browse.webp",
  };
  api.browse.mockResolvedValue({ items: [browseCard], sortOptions: [], selectedSort: null, ascending: null });
  const open = vi.fn();
  const onPage = vi.fn();

  render(<BrowseScreen page={2} genre={null} catalogType={null} open={open} onPage={onPage} onFilters={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "All anime" })).toBeTruthy();
  expect(await screen.findByText("Browse Fixture")).toBeTruthy();
  expect(await screen.findByText("1 title loaded on page 2.")).toBeTruthy();
  expect(screen.getByText("Page 2")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(false);

  await userEvent.setup().click(screen.getByRole("button", { name: "Next page" }));
  expect(onPage).toHaveBeenCalledWith(3);

  await userEvent.setup().click(screen.getByRole("button", { name: "Browse Fixture" }));
  expect(open).toHaveBeenCalledWith(browseCard.url);
  expect(api.browse).toHaveBeenCalledWith(2, { genre: null, catalogType: null }, null, null);
});

it("Browse switches between provider-backed genre and type filters", async () => {
  api.browse.mockResolvedValue(emptyBrowseResult());
  const onFilters = vi.fn();
  const view = render(
    <BrowseScreen page={4} genre="action" catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />
  );

  await screen.findByRole("combobox", { name: "Type filter" });
  await userEvent.setup().click(screen.getByRole("combobox", { name: "Type filter" }));
  await userEvent.setup().click(screen.getByRole("option", { name: "TV" }));
  expect(onFilters).toHaveBeenCalledWith({ genre: null, catalogType: "tv" });

  view.rerender(
    <BrowseScreen page={1} genre={null} catalogType="tv" open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />
  );
  await waitFor(() => expect(api.browse).toHaveBeenLastCalledWith(1, { genre: null, catalogType: "tv" }, null, null));
});

it("drops a genre the active provider does not offer before requesting the catalog", async () => {
  api.browse.mockResolvedValue(emptyBrowseResult());
  const onFilters = vi.fn();

  render(
    <BrowseScreen page={1} genre="anime3rb-only-genre" catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />,
  );

  await waitFor(() => expect(onFilters).toHaveBeenCalledWith({ genre: null, catalogType: null }));
  expect(api.browse).not.toHaveBeenCalled();
});

it("drops a catalog type the active provider does not offer before requesting the catalog", async () => {
  api.browse.mockResolvedValue(emptyBrowseResult());
  const onFilters = vi.fn();

  render(
    <BrowseScreen page={1} genre={null} catalogType="latest" open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />,
  );

  await waitFor(() => expect(onFilters).toHaveBeenCalledWith({ genre: null, catalogType: null }));
  expect(api.browse).not.toHaveBeenCalled();
});

it("Browse requests the catalog without waiting for filter options when no filter is selected", async () => {
  const filters = deferred<Awaited<ReturnType<typeof api.browseFilters>>>();
  api.browseFilters.mockReturnValue(filters.promise);
  api.browse.mockResolvedValue(emptyBrowseResult());

  render(<BrowseScreen page={1} genre={null} catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={vi.fn()} />);

  await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(1));
  expect(api.browse).toHaveBeenCalledWith(1, { genre: null, catalogType: null }, null, null);
  expect(api.browseFilters).toHaveBeenCalledTimes(1);

  await act(async () => {
    filters.resolve({ genres: [{ value: "action", label: "Action" }], types: [] });
    await filters.promise;
  });
  expect(api.browse).toHaveBeenCalledTimes(1);
});

it("Browse requests a supported filtered page once after the filter options load", async () => {
  const filters = deferred<Awaited<ReturnType<typeof api.browseFilters>>>();
  api.browseFilters.mockReturnValue(filters.promise);
  api.browse.mockResolvedValue(emptyBrowseResult());
  const onFilters = vi.fn();

  render(<BrowseScreen page={2} genre="action" catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />);

  expect(api.browse).not.toHaveBeenCalled();
  await act(async () => {
    filters.resolve({ genres: [{ value: "action", label: "Action" }], types: [] });
    await filters.promise;
  });
  await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(1));
  expect(api.browse).toHaveBeenCalledWith(2, { genre: "action", catalogType: null }, null, null);
  expect(onFilters).not.toHaveBeenCalled();
});

it("Browse reset restores the unfiltered catalog", async () => {
  api.browse.mockResolvedValue(emptyBrowseResult());
  const onFilters = vi.fn();
  render(
    <BrowseScreen page={2} genre="action" catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={onFilters} />
  );

  await screen.findByRole("button", { name: "Reset filters" });
  await userEvent.setup().click(screen.getByRole("button", { name: "Reset filters" }));
  expect(onFilters).toHaveBeenCalledWith({ genre: null, catalogType: null });
});

it("Search does not show an older query result after the query changes", async () => {
  const older = deferred<Card[]>();
  const latest = deferred<Card[]>();
  const staleCard: Card = {
    name: "Stale Search Result",
    url: "https://anime3rb.com/titles/stale-search",
    image: "stale.webp",
  };
  const latestCard: Card = {
    name: "Latest Search Result",
    url: "https://anime3rb.com/titles/latest-search",
    image: "latest.webp",
  };
  api.search.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise);

  const view = render(<SearchScreen query="old query" open={vi.fn()} />);
  expect(view.container.querySelector(".skeleton-grid")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Loading results for old query.");
  await waitFor(() => expect(api.search).toHaveBeenCalledTimes(1));

  view.rerender(<SearchScreen query="new query" open={vi.fn()} />);
  expect(view.container.querySelector(".skeleton-grid")).toBeTruthy();
  await waitFor(() => expect(api.search).toHaveBeenCalledTimes(2));

  await act(async () => older.resolve([staleCard]));
  expect(screen.queryByText("Stale Search Result")).toBeNull();

  await act(async () => latest.resolve([latestCard]));
  expect(await screen.findByText("Latest Search Result")).toBeTruthy();
  expect(screen.queryByText("Stale Search Result")).toBeNull();
  expect(api.search).toHaveBeenNthCalledWith(1, "old query", "anime3rb");
  expect(api.search).toHaveBeenNthCalledWith(2, "new query", "anime3rb");
});

const twoProviders = [
  { id: "anime3rb", name: "Anime3rb", capabilities: {} },
  { id: "arabseed", name: "ArabSeed", capabilities: {} },
];

it("Search looks in every provider and shows one result per title with its providers", async () => {
  api.loadProviderRegistry.mockResolvedValue(twoProviders);
  api.search.mockImplementation((_query: string, provider: string) => Promise.resolve(provider === "anime3rb"
    ? [{ name: "Attack on Titan", url: "https://anime3rb.com/titles/attack-on-titan", image: "a.webp" }]
    : [
      { name: "انمي Attack on Titan مترجم", url: "https://myseed.tv/selary/attack-on-titan/", image: "b.webp" },
      { name: "فيلم Titanic 1997 مترجم", url: "https://myseed.tv/titanic-1997/", image: "c.webp" },
    ]));
  const open = vi.fn();
  render(<SearchScreen query="attack on titan" open={open} />);

  expect((await screen.findByRole("heading", { name: /Results for/ })).textContent).toBe("Results for “attack on titan” across 2 providers");
  expect(await screen.findByText("2 results found for attack on titan.")).toBeTruthy();
  expect(api.search.mock.calls).toEqual([["attack on titan", "anime3rb"], ["attack on titan", "arabseed"]]);
  const sources = await screen.findByRole("group", { name: "Providers for Attack on Titan" });
  expect(sources.textContent).toBe("Anime3rbArabSeed");

  await userEvent.setup().click(screen.getByRole("button", { name: "Open Attack on Titan on ArabSeed" }));
  expect(open).toHaveBeenCalledWith("https://myseed.tv/selary/attack-on-titan/");
  await userEvent.setup().click(screen.getByRole("button", { name: "Attack on Titan" }));
  expect(open).toHaveBeenLastCalledWith("https://anime3rb.com/titles/attack-on-titan");
});

it("Search shows a small notice for a failed provider and keeps the others' results", async () => {
  api.loadProviderRegistry.mockResolvedValue(twoProviders);
  let arabseedFails = true;
  api.search.mockImplementation((_query: string, provider: string) => {
    if (provider === "arabseed" && arabseedFails) return Promise.reject(new Error("blocked"));
    return Promise.resolve(provider === "anime3rb"
      ? [{ name: "Naruto", url: "https://anime3rb.com/titles/naruto", image: "a.webp" }]
      : [{ name: "Naruto Shippuden", url: "https://myseed.tv/selary/naruto-shippuden/", image: "b.webp" }]);
  });
  render(<SearchScreen query="naruto" open={vi.fn()} />);

  expect(await screen.findByText("Naruto")).toBeTruthy();
  expect(await screen.findByText("ArabSeed could not be searched.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();

  arabseedFails = false;
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Naruto Shippuden")).toBeTruthy();
  expect(screen.queryByText("ArabSeed could not be searched.")).toBeNull();
  expect(api.search.mock.calls.filter((call) => call[1] === "anime3rb")).toHaveLength(1);
});

it("Browse keeps the new page loading and ignores the previous page response", async () => {
  const older = deferred<BrowseResult>();
  const latest = deferred<BrowseResult>();
  const staleCard: Card = {
    name: "Stale Browse Result",
    url: "https://anime3rb.com/titles/stale-browse",
    image: "stale.webp",
  };
  const latestCard: Card = {
    name: "Latest Browse Result",
    url: "https://anime3rb.com/titles/latest-browse",
    image: "latest.webp",
  };
  api.browse.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise);

  const view = render(<BrowseScreen page={1} genre={null} catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={vi.fn()} />);
  expect(view.container.querySelector(".skeleton-grid")).toBeTruthy();
  await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(1));

  view.rerender(<BrowseScreen page={2} genre={null} catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={vi.fn()} />);
  expect(view.container.querySelector(".skeleton-grid")).toBeTruthy();
  await waitFor(() => expect(api.browse).toHaveBeenCalledTimes(2));

  await act(async () => older.resolve({ items: [staleCard], sortOptions: [], selectedSort: null, ascending: null }));
  expect(screen.queryByText("Stale Browse Result")).toBeNull();

  await act(async () => latest.resolve({ items: [latestCard], sortOptions: [], selectedSort: null, ascending: null }));
  expect(await screen.findByText("Latest Browse Result")).toBeTruthy();
  expect(screen.queryByText("Stale Browse Result")).toBeNull();
  expect(api.browse).toHaveBeenNthCalledWith(1, 1, { genre: null, catalogType: null }, null, null);
  expect(api.browse).toHaveBeenNthCalledWith(2, 2, { genre: null, catalogType: null }, null, null);
});

it("Browse retries failed pages and disables next navigation when no more titles exist", async () => {
  api.browse.mockRejectedValueOnce(new Error("Browse unavailable")).mockResolvedValue(emptyBrowseResult());

  render(<BrowseScreen page={1} genre={null} catalogType={null} open={vi.fn()} onPage={vi.fn()} onFilters={vi.fn()} />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByRole("heading", { name: "No titles found" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
  expect(api.browse).toHaveBeenCalledTimes(2);
});


it("applies only provider-declared sorting, resets to page one, and preserves it while paging alongside filters", async () => {
  const cards: Card[] = [{
    name: "Sorted Fixture",
    url: "https://anime3rb.com/titles/sorted-fixture",
    image: "sorted.webp",
  }];
  api.browse.mockResolvedValue({
    items: cards,
    sortOptions: [
      { value: "title", label: "Title" },
      { value: "score", label: "Score" },
    ],
    selectedSort: "title",
    ascending: false,
  });
  const onPage = vi.fn();
  const props = {
    genre: "action",
    catalogType: null,
    open: vi.fn(),
    onPage,
    onFilters: vi.fn(),
  };
  const view = render(<BrowseScreen page={3} {...props} />);

  expect(await screen.findByRole("combobox", { name: "Sort by" })).toBeTruthy();
  expect(api.browse).toHaveBeenLastCalledWith(3, { genre: "action", catalogType: null }, null, null);

  await userEvent.setup().click(screen.getByRole("combobox", { name: "Sort by" }));
  await userEvent.setup().click(screen.getByRole("option", { name: "Score" }));
  expect(onPage).toHaveBeenCalledWith(1);
  view.rerender(<BrowseScreen page={1} {...props} />);
  await screen.findByText("Sorted Fixture");
  await waitFor(() => expect(api.browse).toHaveBeenLastCalledWith(1, { genre: "action", catalogType: null }, "score", null));

  await userEvent.setup().click(await screen.findByRole("checkbox", { name: "Sort ascending" }));
  expect(onPage).toHaveBeenCalledWith(1);
  await screen.findByText("Sorted Fixture");
  await waitFor(() => expect(api.browse).toHaveBeenLastCalledWith(1, { genre: "action", catalogType: null }, "score", true));

  await userEvent.setup().click(screen.getByRole("button", { name: "Next page" }));
  expect(onPage).toHaveBeenLastCalledWith(2);
  view.rerender(<BrowseScreen page={2} {...props} />);
  await screen.findByText("Sorted Fixture");
  await waitFor(() => expect(api.browse).toHaveBeenLastCalledWith(2, { genre: "action", catalogType: null }, "score", true));
});
