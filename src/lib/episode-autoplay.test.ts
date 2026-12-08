import { expect, it } from "vitest";
import { armEpisodeAutoplay, consumeEpisodeAutoplay } from "./episode-autoplay";

it("consumes the armed episode once", () => {
  armEpisodeAutoplay("https://example.test/episode/2");
  expect(consumeEpisodeAutoplay("https://example.test/episode/1")).toBe(false);
  expect(consumeEpisodeAutoplay("https://example.test/episode/2")).toBe(true);
  expect(consumeEpisodeAutoplay("https://example.test/episode/2")).toBe(false);
});
