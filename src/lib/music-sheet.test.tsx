import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./music-player", () => ({ setExpanded: vi.fn() }));

import { setExpanded } from "./music-player";
import { attachSheet, grabSheet, moveSheet, resetSheet, settleSheet, useMusicSheet, useSheetGestures } from "./music-sheet";

function Sheet() {
  const state = useMusicSheet();
  const gestures = useSheetGestures();
  return (
    <div className="app" data-shell="phone">
      <div data-testid="sheet" data-state={JSON.stringify(state)} ref={attachSheet} {...gestures}>
        <h2>Song</h2>
        <aside className="now-playing-panel">Line</aside>
      </div>
    </div>
  );
}

const state = () => JSON.parse(screen.getByTestId("sheet").dataset.state!);

function pull(target: HTMLElement, dy: number) {
  fireEvent.pointerDown(target, { pointerId: 1, button: 0, clientX: 50, clientY: 100 });
  for (const step of [0.5, 1]) fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: 100 + dy * step });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: 100 + dy });
}

afterEach(() => {
  act(() => resetSheet());
  vi.mocked(setExpanded).mockClear();
});

it("follows the finger up from the bar and opens", () => {
  render(<Sheet />);
  act(() => grabSheet(600, true));
  expect(state()).toMatchObject({ held: true });
  const sheet = screen.getByTestId("sheet");
  expect(sheet.style.opacity).toBe("0");
  act(() => moveSheet(300));
  expect(sheet.style.transform).toBe("translateY(300px)");
  expect(sheet.style.opacity).toBe("");
  act(() => settleSheet(true));
  expect(setExpanded).toHaveBeenLastCalledWith(true);
  expect(sheet.style.transform).toBe("");
  expect(state()).toEqual({ held: false, pulled: true, gone: false });
});

it("closes when pulled down far enough, and springs back when not", () => {
  render(<Sheet />);
  pull(screen.getByText("Song"), 200);
  expect(setExpanded).toHaveBeenLastCalledWith(false);
  expect(state()).toMatchObject({ held: false, gone: true });

  vi.mocked(setExpanded).mockClear();
  pull(screen.getByText("Song"), 14);
  expect(setExpanded).not.toHaveBeenCalledWith(false);
});

it("leaves the lyrics free to scroll", () => {
  render(<Sheet />);
  pull(screen.getByText("Line"), 200);
  expect(setExpanded).not.toHaveBeenCalled();
});
