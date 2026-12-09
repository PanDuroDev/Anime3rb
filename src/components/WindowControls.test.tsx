import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { expect, it, vi } from "vitest";
import { act, render, screen } from "../test/test-utils";
import { WindowControls } from "./WindowControls";

it("swaps the maximize button for restore when the window is maximized", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  let resized: (() => void) | undefined;
  const isMaximized = vi.fn().mockResolvedValue(false);
  vi.mocked(getCurrentWindow).mockReturnValue({
    isMaximized,
    onResized: vi.fn(async (handler: () => void) => {
      resized = handler;
      return vi.fn();
    }),
  } as never);

  render(<WindowControls />);
  expect(screen.getByRole("button", { name: "Maximize" })).toBeTruthy();

  isMaximized.mockResolvedValue(true);
  await act(async () => {
    resized?.();
  });
  expect(screen.getByRole("button", { name: "Restore" })).toBeTruthy();
});
