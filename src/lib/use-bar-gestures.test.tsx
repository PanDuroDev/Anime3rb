import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useBarGestures } from "./use-bar-gestures";

function Bar(props: { onDismiss: () => void; onSettle: (open: boolean) => void; onMove: (y: number) => void; onTap: () => void }) {
  const gestures = useBarGestures({ onDismiss: props.onDismiss, sheet: { grab: props.onMove, move: props.onMove, settle: props.onSettle } });
  return (
    <div data-shell="phone">
      <section data-testid="bar" {...gestures}><button type="button" onClick={props.onTap}>Song</button></section>
    </div>
  );
}

function setup() {
  const calls = { onDismiss: vi.fn(), onSettle: vi.fn(), onMove: vi.fn(), onTap: vi.fn() };
  render(<Bar {...calls} />);
  Object.defineProperty(screen.getByTestId("bar"), "offsetWidth", { value: 300 });
  const drag = (dx: number, dy: number) => {
    const button = screen.getByRole("button");
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 150, clientY: 100 });
    for (const step of [0.5, 1]) {
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 150 + dx * step, clientY: 100 + dy * step });
    }
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 150 + dx, clientY: 100 + dy });
    fireEvent.click(button);
  };
  return { ...calls, drag };
}

it.each([["left", -200], ["right", 200]])("closes the player when swiped %s", (_side, dx) => {
  const { drag, onDismiss, onSettle, onTap } = setup();
  drag(dx, 10);
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(onSettle).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
});

it("pulls Now Playing up with the finger and opens it", () => {
  const { drag, onDismiss, onSettle, onMove, onTap } = setup();
  drag(5, -80);
  // Grabbed at the bar, then half way and all the way up.
  expect(onMove.mock.calls.flat()).toEqual([0, -40, -80]);
  expect(onSettle.mock.calls).toEqual([[true]]);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
});

it("leaves taps to the buttons and ignores a swipe down", () => {
  const { drag, onDismiss, onSettle, onTap } = setup();
  drag(2, 2);
  expect(onTap).toHaveBeenCalledTimes(1);
  drag(0, 120);
  expect(onTap).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onSettle).not.toHaveBeenCalled();
});
