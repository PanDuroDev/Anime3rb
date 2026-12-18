import { beforeEach, expect, it, vi } from "vitest";
import { readProgress, type Progress } from "../lib/api";
import HistoryScreen from "./HistoryScreen";
import { render, screen, userEvent } from "../test/test-utils";

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, readProgress: vi.fn() };
});

vi.mock("../components/Img", () => ({
  Img: ({ src }: { src?: string }) => <span data-testid="history-image">{src || "fallback artwork"}</span>,
}));

const mockReadProgress = vi.mocked(readProgress);

function progress(overrides: Partial<Progress> & { manualWatched?: boolean } = {}): Progress {
  return {
    url: "https://anime3rb.com/episode/example/3",
    name: "Episode 3",
    anime: "Example Anime",
    image: "poster.webp",
    time: 300,
    duration: 1200,
    at: 100,
    ...overrides,
  } as Progress;
}

beforeEach(() => {
  mockReadProgress.mockReturnValue([]);
});

it("shows all saved episodes in recent-first order, including completed records", () => {
  mockReadProgress.mockReturnValue([
    progress({ url: "https://anime3rb.com/episode/example/1", name: "Episode 1", at: 100, time: 120 }),
    progress({ url: "https://anime3rb.com/episode/example/2", name: "Episode 2", at: 300, time: 1104 }),
  ]);

  render(<HistoryScreen onOpenEpisode={vi.fn()} />);

  expect(screen.getByRole("heading", { name: "Watch history" })).toBeTruthy();
  const buttons = screen.getAllByRole("button");
  expect(buttons[0].getAttribute("aria-label")).toBe("Open Episode 2 from Example Anime");
  expect(buttons[1].getAttribute("aria-label")).toBe("Open Episode 1 from Example Anime");
  expect(screen.getByText("Watched")).toBeTruthy();
  expect(screen.getByText("In progress")).toBeTruthy();
});

it("opens the correct anime and episode and falls back safely when metadata is missing", async () => {
  const onOpenEpisode = vi.fn();
  mockReadProgress.mockReturnValue([
    progress({
      url: "https://www.anime3rb.com/episode/one-piece/24",
      name: "",
      anime: "",
      image: "",
      at: 300,
    }),
  ]);

  render(<HistoryScreen onOpenEpisode={onOpenEpisode} />);

  const item = screen.getByRole("button", { name: "Open Episode 24 from Unknown anime" });
  expect(screen.getByText("Episode 24")).toBeTruthy();
  expect(screen.getByTestId("history-image").textContent).toBe("fallback artwork");
  await userEvent.setup().click(item);

  expect(onOpenEpisode).toHaveBeenCalledWith("https://anime3rb.com/titles/one-piece", 24);
});

it("keeps malformed history records visible but prevents unsafe navigation", () => {
  mockReadProgress.mockReturnValue([
    progress({ url: "https://example.com/episode/example/24", anime: "", name: "" }),
  ]);

  render(<HistoryScreen onOpenEpisode={vi.fn()} />);

  const item = screen.getByRole("button", { name: "Open Unknown episode from Unknown anime" });
  expect((item as HTMLButtonElement).disabled).toBe(true);
});

it("shows a useful empty state when no progress records exist", () => {
  render(<HistoryScreen onOpenEpisode={vi.fn()} />);
  expect(screen.getByRole("heading", { name: "No watch history yet" })).toBeTruthy();
});

it("lists episodes under the day or month they were watched", () => {
  const at = (daysAgo: number) => new Date().setHours(12, 0, 0, 0) - daysAgo * 86_400_000;
  mockReadProgress.mockReturnValue([0, 1, 4, 400].map((days) =>
    progress({ url: `https://anime3rb.com/episode/example/${days + 1}`, at: at(days) })));
  render(<HistoryScreen onOpenEpisode={vi.fn()} />);

  const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(at(400));
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent))
    .toEqual(["Today", "Yesterday", "Previous 7 days", month]);
});

it("shows Arabic titles from providers other than Anime3rb, read right to left", () => {
  // Built from code points so the test source stays English-only.
  const arabicTitle = String.fromCodePoint(0x0632, 0x0647, 0x0631, 0x0629);
  const arabicEpisode = String.fromCodePoint(0x062d, 0x0644, 0x0642, 0x0629, 0x0020, 0x0035);
  mockReadProgress.mockReturnValue([
    progress({
      url: "https://qesset.net/clarus/example-5/",
      providerId: "qesset",
      anime: arabicTitle,
      name: arabicEpisode,
      at: 300,
    }),
    progress({
      url: "https://anime3rb.com/episode/example/2",
      providerId: "anime3rb",
      anime: arabicTitle,
      name: arabicEpisode,
      at: 100,
    }),
  ]);

  render(<HistoryScreen onOpenEpisode={vi.fn()} />);

  const title = screen.getByText(arabicTitle);
  expect(title.getAttribute("dir")).toBe("auto");
  expect(screen.getByText(arabicEpisode).getAttribute("dir")).toBe("auto");
  // Anime3rb's catalog is English, so its Arabic text still gives way to fallbacks.
  expect(screen.getByText("Unknown anime")).toBeTruthy();
});
