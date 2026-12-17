import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import type { Anime, Home, Progress } from "./lib/api";
import App from "./App";
import { render, screen, userEvent } from "./test/test-utils";

vi.mock("./components/Img", () => ({
  Img: ({ src }: { src?: string }) => <span data-testid="poster" aria-hidden="true">{src}</span>,
}));

vi.mock("./components/player/Player", () => ({
  default: () => <div data-testid="player">Mock player</div>,
}));

vi.mock("./components/update/UpdateBanner", () => ({
  default: () => null,
}));

const mockInvoke = vi.mocked(invoke);
const appUrl = "https://anime3rb.com/titles/anime-retry-fixture";
const watchUrl = "https://anime3rb.com/titles/watch-retry-fixture";

const homeFixture: Home = {
  rails: [
    {
      title: "Latest Episodes",
      items: [
        {
          name: "Anime Retry Fixture",
          url: "https://anime3rb.com/titles/anime-retry-fixture",
          image: "anime-poster.webp",
        },
      ],
    },
  ],
};

const savedProgress: Progress = {
  url: "https://anime3rb.com/episode/continue-series/3",
  name: "Episode 3",
  anime: "Continue Series",
  image: "continue-poster.webp",
  time: 120,
  duration: 1200,
  at: 1,
};

const watchProgress: Progress = {
  url: "https://anime3rb.com/episode/watch-retry-fixture/1",
  name: "Episode 1",
  anime: "Watch Retry Fixture",
  image: "watch-poster.webp",
  time: 90,
  duration: 1200,
  at: 2,
};

beforeEach(() => {
  localStorage.setItem("a3:progress", JSON.stringify([savedProgress, watchProgress]));
});

function animeFixture(url: string): Anime {
  const slug = url.split("/").pop() ?? "fixture";
  return {
    name: url === "https://anime3rb.com/titles/watch-retry-fixture" ? "Watch Retry Fixture" : "Anime Retry Fixture",
    url,
    image: "anime-poster.webp",
    description: "Deterministic retry fixture",
    genres: [],
    episodes: [
      {
        number: 1,
        name: "Episode 1",
        url: `https://anime3rb.com/episode/${slug}/1`,
      },
    ],
  };
}

function configureNativeRequests(options: {
  failHomeFirst?: boolean;
  failAnimeFirst?: string;
} = {}) {
  const attempts = new Map<string, number>();

  mockInvoke.mockImplementation(async (command, args) => {
    const url = (args as { url?: string } | undefined)?.url ?? "";
    const key = command === "anime" ? `anime:${url}` : command;
    const count = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, count);

    if (command === "home") {
      if (options.failHomeFirst && count === 1) {
        throw new Error("Home temporarily unavailable");
      }
      return homeFixture as never;
    }

    if (command === "anime") {
      if (url === options.failAnimeFirst && count === 1) {
        throw new Error("Anime data temporarily unavailable");
      }
      return animeFixture(url) as never;
    }

    if (command === "filler_classifications") {
      return {} as never;
    }

    throw new Error(`Unexpected native command in App retry test: ${command}`);
  });

  return attempts;
}

it("retries Home catalog loading and keeps Continue watching usable", async () => {
  const attempts = configureNativeRequests({ failHomeFirst: true });
  render(<App />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("Continue Series")).toBeTruthy();

  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(screen.getByText("Continue Series")).toBeTruthy();
  expect(attempts.get("home")).toBe(2);
});

it("retries Anime details loading from the same screen", async () => {
  const attempts = configureNativeRequests({ failAnimeFirst: "https://anime3rb.com/titles/anime-retry-fixture" });

  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  await userEvent.setup().click(
    await screen.findByRole("button", { name: "Anime Retry Fixture" }),
  );

  expect(await screen.findByRole("alert")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(
    await screen.findByRole("heading", { name: "Anime Retry Fixture" }),
  ).toBeTruthy();
  expect(attempts.get(`anime:${appUrl}`)).toBe(2);
});

it("retries Watch episode data and renders the player after recovery", async () => {
  const attempts = configureNativeRequests({ failAnimeFirst: watchUrl });

  // Exercise the direct Watch route rather than relying on Home's local
  // Continue watching shelf to discover the title before opening playback.
  window.history.replaceState(null, "", "/watch/watch-retry-fixture/1");
  render(<App />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByTestId("player")).toBeTruthy();
  expect(attempts.get(`anime:${watchUrl}`)).toBe(2);
});
