import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import type { Card } from "../lib/api";
import { render, screen, userEvent } from "../test/test-utils";
import { Rail } from "./Catalog";

vi.mock("./Img", () => ({
  Img: () => <span aria-hidden="true" />,
}));

const item: Card = {
  name: "Rail direction fixture",
  url: "https://anime3rb.com/titles/rail-direction-fixture",
  image: "",
};

let originalDirection = "";

beforeEach(() => {
  originalDirection = document.documentElement.dir;
});

afterEach(() => {
  document.documentElement.dir = originalDirection;
});

function setScrollMetrics(element: HTMLDivElement, direction: "ltr" | "rtl") {
  element.style.direction = direction;
  Object.defineProperties(element, {
    clientWidth: { configurable: true, value: 100 },
    scrollWidth: { configurable: true, value: 300 },
    scrollLeft: { configurable: true, writable: true, value: 0 },
  });
  const scrollBy = vi.fn();
  Object.defineProperty(element, "scrollBy", { configurable: true, value: scrollBy });
  return scrollBy;
}

it("tracks RTL logical edges and scrolls toward the shelf end", async () => {
  document.documentElement.dir = "rtl";
  const view = render(<Rail title="Trending" items={[item]} open={vi.fn()} />);
  const scroller = view.container.querySelector<HTMLDivElement>(".rail-scroll");
  expect(scroller).not.toBeNull();
  const scrollBy = setScrollMetrics(scroller!, "rtl");
  fireEvent.scroll(scroller!);

  const start = screen.getByRole("button", { name: "Scroll Trending shelf to start" });
  const end = screen.getByRole("button", { name: "Scroll Trending shelf to end" });
  expect(start.hasAttribute("disabled")).toBe(true);
  expect(end.hasAttribute("disabled")).toBe(false);

  await userEvent.setup().click(end);
  expect(scrollBy).toHaveBeenCalledWith({ left: -90, behavior: "smooth" });

  scroller!.scrollLeft = -200;
  fireEvent.scroll(scroller!);
  expect(start.hasAttribute("disabled")).toBe(false);
  expect(end.hasAttribute("disabled")).toBe(true);
});

it("keeps the shelf end scrolling direction correct in LTR", async () => {
  document.documentElement.dir = "ltr";
  const view = render(<Rail title="Trending" items={[item]} open={vi.fn()} />);
  const scroller = view.container.querySelector<HTMLDivElement>(".rail-scroll");
  expect(scroller).not.toBeNull();
  const scrollBy = setScrollMetrics(scroller!, "ltr");
  fireEvent.scroll(scroller!);

  await userEvent.setup().click(screen.getByRole("button", { name: "Scroll Trending shelf to end" }));
  expect(scrollBy).toHaveBeenCalledWith({ left: 90, behavior: "smooth" });
});
