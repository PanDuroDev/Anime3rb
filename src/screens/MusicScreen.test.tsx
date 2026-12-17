import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UNSUPPORTED_THEMES } from "../lib/music-api";
import { Unavailable } from "../components/music/MusicLists";

afterEach(cleanup);

it("names the sources that aren't answering and asks them again", () => {
  const retry = vi.fn();
  render(<Unavailable sources={["youtube", "animethemes"]} onRetry={retry} />);
  expect(screen.getByText("YouTube and AnimeThemes aren't answering")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
});

it("offers no retry for audio this device can't play", () => {
  render(<Unavailable sources={[UNSUPPORTED_THEMES]} onRetry={vi.fn()} />);
  expect(screen.getByText("Anime themes can't play on this device")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
