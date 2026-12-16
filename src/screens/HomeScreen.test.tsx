import { fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { readProgress, saveProgress } from "../lib/api";
import { render, screen } from "../test/test-utils";
import HomeScreen from "./HomeScreen";

it("takes every episode of a removed Continue watching card out of the saved history", async () => {
  const row = { image: "", time: 400, duration: 1200 };
  saveProgress({ ...row, url: "https://anime3rb.com/episode/naruto/1", name: "Episode 1", anime: "Naruto", at: 1 });
  saveProgress({ ...row, url: "https://anime3rb.com/episode/bleach/1", name: "Episode 1", anime: "Bleach", at: 2 });
  saveProgress({ ...row, url: "https://anime3rb.com/episode/naruto/2", name: "Episode 2", anime: "Naruto", at: 3 });
  render(<HomeScreen open={vi.fn()} resume={vi.fn()} />);
  // The latest card, Naruto, comes first.
  fireEvent.click((await screen.findAllByRole("button", { name: /remove/i }))[0]);
  expect(readProgress().map((entry) => entry.anime)).toEqual(["Bleach"]);
});
