import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { act, render, screen } from "../test/test-utils";
import { Img } from "./Img";

const mockInvoke = vi.mocked(invoke);

it("renders the poster from raw bytes through a Blob URL", async () => {
  const source = "https://images.example.test/anime-poster.webp";
  const mime = new TextEncoder().encode("image/webp");
  const framed = new Uint8Array([mime.length, ...mime, 1, 2, 3]);
  let resolveImage: ((value: ArrayBuffer) => void) | undefined;
  const createObjectURL = vi.fn((_blob: Blob) => "blob:poster-1");
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });

  mockInvoke.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveImage = resolve;
    }),
  );

  render(<Img src={source} alt="Anime poster" />);

  expect(screen.queryByRole("img", { name: "Anime poster" })).toBeNull();

  await act(async () => {
    resolveImage?.(framed.buffer);
  });

  const image = await screen.findByRole("img", { name: "Anime poster" });
  expect(image.getAttribute("src")).toBe("blob:poster-1");
  expect(mockInvoke).toHaveBeenCalledWith("image_bytes", { url: source });
  const blob = createObjectURL.mock.calls[0][0];
  expect(blob.type).toBe("image/webp");
  expect(blob.size).toBe(3);
  mockInvoke.mockReset();
});

it("falls back to the data-URL command for images other providers serve", async () => {
  const source = "https://image.tmdb.org/t/p/w500/poster.jpg";
  mockInvoke.mockImplementation(async (command) => {
    if (command === "image_bytes") throw new Error("This image is served by the data-URL image command");
    return "data:image/png;base64,AA==";
  });

  render(<Img src={source} alt="Movie poster" />);

  const image = await screen.findByRole("img", { name: "Movie poster" });
  expect(image.getAttribute("src")).toBe("data:image/png;base64,AA==");
  expect(mockInvoke).toHaveBeenCalledWith("image", { url: source });
  mockInvoke.mockReset();
});

it("shows the decorative fallback when no source is provided", () => {
  render(<Img />);

  expect(screen.getByText("KUROGANE")).toBeTruthy();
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
  expect(screen.getByText("KUROGANE")).toBeTruthy();
});
