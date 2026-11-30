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
