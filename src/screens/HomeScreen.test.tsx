import { invoke } from "@tauri-apps/api/core";
import { fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { readProgress, saveProgress } from "../lib/api";
import { rememberMaturityVerdict } from "../lib/content-visibility";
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

const homeWith = (slug: string) => {
  const url = `https://anime3rb.com/titles/${slug}`;
  rememberMaturityVerdict(`anime3rb:${url}`, false);
  return { rails: [{ title: "Recently added", items: [{ name: slug, url, image: "" }] }] };
};

/** What the device kept, an hour old, and what the provider answers. */
function homeAnswers(kept: unknown, home: () => Promise<unknown>) {
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "kept_catalog") {
      const { requests } = args as { requests: Array<{ kind: string }> };
      return requests.map(({ kind }) => (kind === "home" && kept ? { age: 60 * 60 * 1000, value: kept } : null)) as never;
    }
    if (command === "home") return await home() as never;
    throw new Error("not in this test");
  });
}

it("keeps last time's Home when the provider fails, and says so", async () => {
  homeAnswers(homeWith("last-time"), () => Promise.reject(new Error("HTTP 503")));
  const { container } = render(<HomeScreen open={vi.fn()} resume={vi.fn()} />);
  expect(await screen.findByText("Home could not be refreshed.")).toBeTruthy();
  expect([...container.querySelectorAll(".rail")].pop()?.textContent).toContain("last-time");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

it("shows last time's Home until the provider answers, then the new one", async () => {
  let answer!: (value: unknown) => void;
  homeAnswers(homeWith("last-time"), () => new Promise((resolve) => { answer = resolve; }));
  const { container } = render(<HomeScreen open={vi.fn()} resume={vi.fn()} />);
  const shelf = () => [...container.querySelectorAll(".rail")].pop()?.textContent;
  await waitFor(() => expect(shelf()).toContain("last-time"));
  answer(homeWith("this-time"));
  await waitFor(() => expect(shelf()).toContain("this-time"));
  expect(shelf()).not.toContain("last-time");
});
