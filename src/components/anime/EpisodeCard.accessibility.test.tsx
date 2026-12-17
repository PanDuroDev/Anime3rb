import { beforeEach, expect, it, vi } from "vitest";
import type { Episode } from "../../lib/api";
import { render, screen, userEvent } from "../../test/test-utils";
import EpisodeCard from "./EpisodeCard";

const artwork = vi.hoisted(() => ({ load: vi.fn().mockResolvedValue(null) }));
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, episodeCatalogThumbnail: artwork.load };
});
vi.mock("../Img", () => ({ Img: () => <span aria-hidden="true" /> }));

beforeEach(() => {
  artwork.load.mockResolvedValue(null);
});

it("exposes current episode state and keeps the card keyboard-operable", async () => {
  const episode: Episode = { number: 7, name: "Episode 7 - A New Journey", url: "https://anime3rb.com/titles/keyboard-fixture/episode/7" };
  const onPlay = vi.fn();
  const user = userEvent.setup();
  render(<EpisodeCard animeUrl="https://anime3rb.com/titles/keyboard-fixture" animeName="Keyboard Fixture" fallbackImage="" item={episode} current onPlay={onPlay} layout="sidebar" />);

  const card = screen.getByRole("button", { name: /Episode 7.*A New Journey/ });
  expect(card.getAttribute("aria-current")).toBe("true");
  await user.tab();
  expect(document.activeElement).toBe(card);
  await user.keyboard("{Enter}");
  expect(onPlay).toHaveBeenCalledWith(7);
});
