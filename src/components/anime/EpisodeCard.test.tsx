import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import type { Episode, Progress } from "../../lib/api";
import { render, screen, userEvent } from "../../test/test-utils";
import EpisodeCard, { episodeTitle } from "./EpisodeCard";

vi.mock("../Img", () => ({
  Img: ({ src }: { src?: string }) => (
    <span data-testid="fallback-art">{src}</span>
  ),
}));

const mockInvoke = vi.mocked(invoke);

it("allows a manual unwatched override and does not trigger playback when toggled", async () => {
  const episode: Episode = {
    number: 12,
    name: "Episode 12",
    url: "https://anime3rb.com/episode/example/12",
  };
  const onPlay = vi.fn();
  const onToggleWatched = vi.fn();

  mockInvoke.mockResolvedValue("");

  render(
    <EpisodeCard
      animeUrl="https://anime3rb.com/titles/example"
      animeName="Example Anime"
      fallbackImage=""
      item={episode}
      current={false}
      progress={{
        url: episode.url,
        name: episode.name,
        anime: "Example Anime",
        image: "",
        time: 1200,
        duration: 1200,
        at: 1,
        manualWatched: false,
      }}
      onPlay={onPlay}
      onToggleWatched={onToggleWatched}
    />,
  );

  expect(screen.queryByText("Watched")).toBeNull();
  const toggle = screen.getByRole("button", { name: "Mark episode 12 as watched" });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(toggle.querySelector("svg")).not.toBeNull();
  await userEvent.setup().click(toggle);

  expect(onToggleWatched).toHaveBeenCalledWith(true);
  expect(onPlay).not.toHaveBeenCalled();
});

it("allows a manual watched status with no playback progress and can reverse it", async () => {
  const episode: Episode = {
    number: 13,
    name: "Episode 13",
    url: "https://anime3rb.com/episode/example/13",
  };
  const onPlay = vi.fn();
  const onToggleWatched = vi.fn();

  mockInvoke.mockResolvedValue("");

  render(
    <EpisodeCard
      animeUrl="https://anime3rb.com/titles/example"
      animeName="Example Anime"
      fallbackImage=""
      item={episode}
      current={false}
      progress={{
        url: episode.url,
        name: "Episode 13",
        anime: "Example Anime",
        image: "",
        time: 0,
        duration: 0,
        at: 1,
        manualWatched: true,
      }}
      onPlay={onPlay}
      onToggleWatched={onToggleWatched}
    />,
  );

  expect(screen.getByText("Watched")).toBeTruthy();
  const toggle = screen.getByRole("button", { name: "Mark episode 13 as unwatched" });
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(toggle.querySelector("svg")).not.toBeNull();
  await userEvent.setup().click(toggle);

  expect(onToggleWatched).toHaveBeenCalledWith(false);
  expect(onPlay).not.toHaveBeenCalled();
});

it("shows watched progress and calls the episode navigation callback", async () => {
  const episode: Episode = {
    number: 12,
    name: "Episode 12 - A New Beginning",
    url: "https://anime3rb.com/episode/example/12",
  };
  const progress: Progress = {
    url: episode.url,
    name: episode.name,
    anime: "Example Anime",
    image: "https://images.example.test/poster.webp",
    time: 1200,
    duration: 1200,
    at: 1,
  };
  const onPlay = vi.fn();

  mockInvoke.mockResolvedValue("");

  render(
    <EpisodeCard
      animeUrl="https://anime3rb.com/titles/example"
      animeName="Example Anime"
      fallbackImage="https://images.example.test/poster.webp"
      item={episode}
      current
      progress={progress}
      onPlay={onPlay}
    />,
  );

  const card = screen.getByRole("button", { name: /Episode 12/ });
  expect(card.className).toContain("is-current");
  expect(screen.getByText("Watched")).toBeTruthy();
  expect(screen.getByText("A New Beginning")).toBeTruthy();

  await userEvent.setup().click(card);
  expect(onPlay).toHaveBeenCalledWith(12);
});

it("does not request episode catalogue artwork for providers without an anime catalogue", () => {
  mockInvoke.mockClear();
  render(
    <EpisodeCard
      animeUrl="https://cno.to/tv/1"
      animeName="Example Series"
      providerId="cno"
      fallbackImage=""
      item={{ number: 1, name: "Episode 1", url: "https://cno.to/tv/1/1/1" }}
      current={false}
      onPlay={vi.fn()}
    />,
  );
  expect(mockInvoke).not.toHaveBeenCalledWith("episode_catalog_thumbnail", expect.anything());
});

it("hides an Arabic episode subtitle from Anime3rb only", () => {
  // Built from code points so the test source stays English-only.
  const arabicSubtitle = String.fromCodePoint(0x0628, 0x062f, 0x0627, 0x064a, 0x0629);
  expect(episodeTitle(`Episode 3 - ${arabicSubtitle}`, 3)).toBe("");
  expect(episodeTitle(`Episode 3 - ${arabicSubtitle}`, 3, "anime3rb")).toBe("");
  expect(episodeTitle("Episode 3 - Romance Dawn", 3)).toBe("Romance Dawn");
  expect(episodeTitle("Episode 3", 3)).toBe("");
  for (const provider of ["topcinema", "akwam", "arabseed", "wyn", "qesset"]) {
    expect(episodeTitle(`Episode 3 - ${arabicSubtitle}`, 3, provider)).toBe(arabicSubtitle);
  }
});

it("says how much is left, and offers its actions on a right click", async () => {
  const episode: Episode = { number: 3, name: "Episode 3", url: "https://anime3rb.com/episode/example/3" };
  const onPlay = vi.fn();
  const onToggleWatched = vi.fn();
  mockInvoke.mockResolvedValue("");
  render(
    <EpisodeCard
      animeUrl="https://anime3rb.com/titles/example"
      animeName="Example Anime"
      fallbackImage=""
      item={episode}
      current={false}
      progress={{ url: episode.url, name: episode.name, anime: "Example Anime", image: "", time: 600, duration: 1410, at: 1 }}
      onPlay={onPlay}
      onToggleWatched={onToggleWatched}
    />,
  );
  expect(screen.getByText("14 min left")).toBeTruthy();

  const user = userEvent.setup();
  const card = screen.getByRole("button", { name: /^Episode 3/ });
  await user.pointer({ keys: "[MouseRight]", target: card });
  expect(screen.getByRole("menu", { name: "Actions for episode 3" })).toBeTruthy();
  await user.click(screen.getByRole("menuitem", { name: "Mark as watched" }));
  expect(onToggleWatched).toHaveBeenCalledWith(true);
  expect(onPlay).not.toHaveBeenCalled();

  await user.pointer({ keys: "[MouseRight]", target: card });
  await user.click(screen.getByRole("menuitem", { name: "Play" }));
  expect(onPlay).toHaveBeenCalledExactlyOnceWith(3);
});
