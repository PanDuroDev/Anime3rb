import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { act, render, screen } from "../test/test-utils";
import { Img } from "./Img";

const mockInvoke = vi.mocked(invoke);

it("renders the proxied image after the native request resolves", async () => {
  const source = "https://images.example.test/anime-poster.webp";
  let resolveImage: ((value: string) => void) | undefined;

  mockInvoke.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveImage = resolve;
    }),
  );

  render(<Img src={source} alt="Anime poster" />);

  expect(screen.queryByRole("img", { name: "Anime poster" })).toBeNull();

  await act(async () => {
    resolveImage?.("data:image/png;base64,AA==");
  });

  const image = await screen.findByRole("img", { name: "Anime poster" });
  expect(image.getAttribute("src")).toBe("data:image/png;base64,AA==");
  expect(mockInvoke).toHaveBeenCalledWith("image", { url: source });
});

it("shows the decorative fallback when no source is provided", () => {
  render(<Img />);

  expect(screen.getByText("ANIME3RB")).toBeTruthy();
  expect(mockInvoke).not.toHaveBeenCalled();
});

it("shows the Kitsu poster when the provider cover fails to load", async () => {
  mockInvoke.mockRejectedValue(new Error("Unsupported image URL"));
  const kitsu = "https://media.kitsu.app/anime/1/poster_image/large.jpg";

  render(<Img src="https://images.example.test/missing.webp" fallbackSrc={kitsu} alt="Anime poster" />);

  const image = await screen.findByRole("img", { name: "Anime poster" }, { timeout: 2000 });
  expect(image.getAttribute("src")).toBe(kitsu);
  mockInvoke.mockReset();
});

it("shows the Kitsu poster when the provider has no cover", () => {
  const kitsu = "https://media.kitsu.app/anime/1/poster_image/large.jpg";
  render(<Img fallbackSrc={kitsu} alt="Anime poster" />);
  expect(screen.getByRole("img", { name: "Anime poster" }).getAttribute("src")).toBe(kitsu);
  expect(mockInvoke).not.toHaveBeenCalled();
});

it("ignores a fallback poster from a host outside Kitsu", () => {
  render(<Img fallbackSrc="https://evil.test/poster.jpg" alt="Anime poster" />);
  expect(screen.queryByRole("img", { name: "Anime poster" })).toBeNull();
  expect(screen.getByText("ANIME3RB")).toBeTruthy();
});
