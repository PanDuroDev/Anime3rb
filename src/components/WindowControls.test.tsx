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

it("dims the traffic lights while another app is focused", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  let focusChanged: ((event: { payload: boolean }) => void) | undefined;
  const isFocused = vi.fn().mockResolvedValue(true);
  vi.mocked(getCurrentWindow).mockReturnValue({
    isMaximized: vi.fn().mockResolvedValue(false),
    isFocused,
    onResized: vi.fn().mockResolvedValue(vi.fn()),
    onFocusChanged: vi.fn(async (handler: (event: { payload: boolean }) => void) => {
      focusChanged = handler;
      return vi.fn();
    }),
  } as never);

  render(<WindowControls />);
  await act(async () => {});
  const controls = document.querySelector(".window-controls") as HTMLElement;
  expect(isFocused).toHaveBeenCalled();
  expect(controls.classList.contains("is-inactive")).toBe(false);

  await act(async () => {
    focusChanged?.({ payload: false });
  });
  expect(controls.classList.contains("is-inactive")).toBe(true);

  await act(async () => {
    focusChanged?.({ payload: true });
  });
  expect(controls.classList.contains("is-inactive")).toBe(false);
});

it("shows active traffic lights when the window gains focus just after launch", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(isTauri).mockReturnValue(true);
    // At mount the native window is not focused yet; a moment later it is.
    const isFocused = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    vi.mocked(getCurrentWindow).mockReturnValue({
      isMaximized: vi.fn().mockResolvedValue(false),
      isFocused,
      onResized: vi.fn().mockResolvedValue(vi.fn()),
      onFocusChanged: vi.fn().mockResolvedValue(vi.fn()),
    } as never);

    render(<WindowControls />);
    await act(async () => {});
    const controls = document.querySelector(".window-controls") as HTMLElement;
    expect(controls.classList.contains("is-inactive")).toBe(true);

    await act(async () => { vi.advanceTimersByTime(400); });
    expect(controls.classList.contains("is-inactive")).toBe(false);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("follows page focus events even before the native listener is ready", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(getCurrentWindow).mockReturnValue({
    isMaximized: vi.fn().mockResolvedValue(false),
    isFocused: vi.fn().mockResolvedValue(false),
    onResized: vi.fn().mockResolvedValue(vi.fn()),
    onFocusChanged: vi.fn(() => new Promise(() => {})),
  } as never);

  render(<WindowControls />);
  await act(async () => {});
  const controls = document.querySelector(".window-controls") as HTMLElement;

  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(controls.classList.contains("is-inactive")).toBe(false);
  await act(async () => { window.dispatchEvent(new Event("blur")); });
  expect(controls.classList.contains("is-inactive")).toBe(true);
});
