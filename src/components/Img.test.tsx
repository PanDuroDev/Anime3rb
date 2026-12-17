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

it("asks a dead poster's server twice, and not again through another command", async () => {
  mockInvoke.mockRejectedValue(new Error("HTTP 404"));
  render(<Img src="https://image.tmdb.org/t/p/w500/gone.jpg" alt="Movie poster" />);
  await screen.findByText("KUROGANE", undefined, { timeout: 2000 });
  // The failure used to clear itself, and the poster was asked for endlessly.
  await act(() => new Promise((resolve) => { window.setTimeout(resolve, 800); }));
  expect(screen.getByText("KUROGANE")).toBeTruthy();
  const asked = mockInvoke.mock.calls.map(([command]) => command).filter((command) => command.startsWith("image"));
  expect(asked).toEqual(["image_bytes", "image_bytes"]);
  mockInvoke.mockReset();
});

it("lets the posters used longest ago go once they take too much memory", async () => {
  const mime = new TextEncoder().encode("image/webp");
  let made = 0;
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => `blob:large-${made += 1}` });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  mockInvoke.mockImplementation(async () => {
    const framed = new Uint8Array(1 + mime.length + 10 * 1024 * 1024);
    framed.set([mime.length, ...mime]);
    return framed.buffer as never;
  });
  const show = async (name: string) => {
    const view = render(<Img src={`https://images.example.test/${name}.webp`} alt={name} />);
    await screen.findByRole("img", { name });
    view.unmount();
  };
  await show("one");
  await show("two");
  // Used again, so "two" is the older one when the third arrives.
  await show("one");
  await show("three");
  expect(made).toBe(3);
  expect(revoke.mock.calls.map(([url]) => url)).not.toContain("blob:large-1");
  expect(revoke).toHaveBeenCalledWith("blob:large-2");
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
