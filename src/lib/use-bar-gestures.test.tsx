import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useBarGestures } from "./use-bar-gestures";

function Bar(props: { onDismiss: () => void; onOpen: () => void; onTap: () => void }) {
  const gestures = useBarGestures(props);
  return (
    <div data-shell="phone">
      <section data-testid="bar" {...gestures}><button type="button" onClick={props.onTap}>Song</button></section>
    </div>
  );
}

function setup() {
  const calls = { onDismiss: vi.fn(), onOpen: vi.fn(), onTap: vi.fn() };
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
  const { drag, onDismiss, onOpen, onTap } = setup();
  drag(dx, 10);
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(onOpen).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
});

it("opens Now Playing when swiped up", () => {
  const { drag, onDismiss, onOpen, onTap } = setup();
  drag(5, -80);
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
});

it("leaves taps to the buttons and ignores a swipe down", () => {
  const { drag, onDismiss, onOpen, onTap } = setup();
  drag(2, 2);
  expect(onTap).toHaveBeenCalledTimes(1);
  drag(0, 120);
  expect(onTap).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onOpen).not.toHaveBeenCalled();
});
