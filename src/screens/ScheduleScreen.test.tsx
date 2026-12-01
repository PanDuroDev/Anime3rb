import { beforeEach, expect, it, vi } from "vitest";
import { animeSchedule } from "../lib/api";
import ScheduleScreen from "./ScheduleScreen";
import { render, screen, userEvent } from "../test/test-utils";

vi.mock("../lib/use-personal-library", () => ({
  usePersonalLibrary: () => ({
    entries: [{
      url: "https://anime3rb.com/titles/schedule-fixture",
      name: "Schedule Fixture",
      image: "",
      lists: ["watchlist"],
      addedAt: 1,
      updatedAt: 1,
    }],
  }),
}));

vi.mock("../lib/api", () => ({
  animeSchedule: vi.fn(),
}));

const mockAnimeSchedule = vi.mocked(animeSchedule);

beforeEach(() => {
  mockAnimeSchedule.mockReset();
});

it("loads and displays date-only upcoming episode entries on demand", async () => {
  mockAnimeSchedule.mockResolvedValue({
    matched: true,
    providerUrl: "https://kitsu.io/anime/123",
    episodes: [{
      id: "episode-4",
      number: 4,
      title: "Next episode",
      airDate: "2026-12-03",
    }],
  });
  const user = userEvent.setup();

  render(<ScheduleScreen onBrowse={vi.fn()} />);
  await user.click(screen.getByRole("button", {
    name: "Show release dates for Schedule Fixture",
  }));

  expect(await screen.findByText("Next episode")).toBeTruthy();
  expect(screen.getByText("Episode 4")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Source: Kitsu" }).getAttribute("href"))
    .toBe("https://kitsu.io/anime/123");
  expect(mockAnimeSchedule).toHaveBeenCalledTimes(1);
});

it("explains when no verified schedule match exists", async () => {
  mockAnimeSchedule.mockResolvedValue({
    matched: false,
    providerUrl: null,
    episodes: [],
  });
  const user = userEvent.setup();

  render(<ScheduleScreen onBrowse={vi.fn()} />);
  await user.click(screen.getByRole("button", {
    name: "Show release dates for Schedule Fixture",
  }));

  expect(await screen.findByText("No verified release schedule is available for this title."))
    .toBeTruthy();
});
