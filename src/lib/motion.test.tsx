import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enterPage, exits, restorePageScroll, slideHighlight } from "./motion";
import { pressScale, startPressFeedback } from "./press-feedback";
import { glideBy, stretch, throwVelocity } from "./use-drag-scroll";

const animate = vi.fn(() => ({ cancel: () => undefined }) as unknown as Animation);

beforeEach(() => {
  vi.useFakeTimers();
  animate.mockClear();
  Element.prototype.animate = animate as unknown as typeof Element.prototype.animate;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
  delete (Element.prototype as Partial<Element>).animate;
});

let close: () => void;
function Menu() {
  const [open, setOpen] = useState(true);
  close = () => setOpen(false);
  return <div>{open && <div ref={exits.menu} id="menu" role="menu">Items</div>}</div>;
}

it("leaves an inert picture of a closed menu, then removes it", async () => {
  const { container } = render(<Menu />);
  await act(async () => close());
  const ghost = container.querySelector(".is-ghost")!;
  expect(ghost.textContent).toBe("Items");
  expect(ghost.id).toBe("");
  expect(ghost.getAttribute("aria-hidden")).toBe("true");
  vi.advanceTimersByTime(200);
  expect(container.querySelector(".is-ghost")).toBeNull();
});

it("removes a closed menu at once when motion is unavailable", async () => {
  delete (Element.prototype as Partial<Element>).animate;
  const { container } = render(<Menu />);
  await act(async () => close());
  expect(container.querySelector(".is-ghost")).toBeNull();
});

it("waits for a loading page before bringing it in", async () => {
  const main = document.createElement("main");
  main.innerHTML = '<div class="screen-loading"></div>';
  enterPage(main, "forward");
  expect(animate).not.toHaveBeenCalled();
  main.innerHTML = "<section></section>";
  await Promise.resolve();
  expect(animate).toHaveBeenCalledTimes(2);
});

function scroller(height: number) {
  const main = document.createElement("main");
  main.id = "main-content";
  main.style.overflowY = "auto";
  document.body.append(main);
  Object.defineProperty(main, "clientHeight", { value: 100 });
  Object.defineProperty(main, "scrollHeight", { configurable: true, value: height });
  return main;
}

it("returns to the old place once the page is long enough", () => {
  const main = scroller(200);
  restorePageScroll(500);
  expect(main.scrollTop).toBe(0);
  Object.defineProperty(main, "scrollHeight", { value: 900 });
  vi.advanceTimersByTime(50);
  expect(main.scrollTop).toBe(500);
});

it("gives up its place when the person scrolls first", () => {
  const main = scroller(200);
  restorePageScroll(500);
  window.dispatchEvent(new Event("wheel"));
  Object.defineProperty(main, "scrollHeight", { value: 900 });
  vi.advanceTimersByTime(5000);
  expect(main.scrollTop).toBe(0);
});

it("does not slide a highlight from a link that is gone", () => {
  slideHighlight(document.createElement("a"), document.createElement("a"));
  expect(animate).not.toHaveBeenCalled();
});

it("presses small buttons more than wide rows", () => {
  expect(pressScale(36, 36)).toBe(0.92);
  expect(pressScale(1000, 48)).toBeCloseTo(0.99);
});

function press(type: string, target: Element, pointerType = "mouse") {
  const event = new MouseEvent(type, { bubbles: true, button: 0 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, isPrimary: { value: true } });
  target.dispatchEvent(event);
}

it("does not press a button when a touch turns into a scroll", () => {
  const stop = startPressFeedback();
  const button = document.createElement("button");
  button.getBoundingClientRect = () => ({ width: 40, height: 40 }) as DOMRect;
  document.body.append(button);
  press("pointerdown", button, "touch");
  press("pointercancel", button, "touch");
  vi.advanceTimersByTime(200);
  expect(animate).not.toHaveBeenCalled();
  press("pointerdown", button);
  press("pointerup", button);
  expect(animate).toHaveBeenCalledTimes(2);
  stop();
});

it("throws a shelf only when the pointer was still moving", () => {
  const samples = [{ x: 0, at: 0 }, { x: 50, at: 25 }, { x: 100, at: 50 }];
  expect(throwVelocity(samples, 60)).toBe(2);
  expect(throwVelocity(samples, 400)).toBe(0);
});

it("gives less and less past the end", () => {
  expect(stretch(0)).toBe(0);
  expect(stretch(100)).toBeGreaterThan(stretch(50));
  expect(stretch(5000)).toBeLessThan(56);
  expect(stretch(-50)).toBe(-stretch(50));
});

it("jumps a shelf straight there when motion is unavailable", () => {
  delete (Element.prototype as Partial<Element>).animate;
  const box = document.createElement("div");
  box.scrollBy = vi.fn();
  glideBy(box, 300);
  expect(box.scrollBy).toHaveBeenCalledWith({ left: 300, behavior: "auto" });
});
