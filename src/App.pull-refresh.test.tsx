import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import App from "./App";
import { act, render, screen } from "./test/test-utils";

vi.mock("./components/Img", () => ({ Img: () => null }));
vi.mock("./components/update/UpdateBanner", () => ({ default: () => null }));

it("loads Home again when it is pulled down, and only then", async () => {
  let answer = "First answer";
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command !== "home") throw new Error("not in this test");
    return { rails: [{ title: "Latest Episodes", items: [{ name: answer, url: "https://anime3rb.com/titles/a", image: "" }] }] };
  });
  const homeRequests = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "home").length;

  render(<App />);
  expect((await screen.findAllByText("First answer")).length).toBeGreaterThan(0);
  expect(homeRequests()).toBe(1);
  answer = "Second answer";

  const main = document.getElementById("main-content")!;
  // jsdom has no document.scrollingElement; <main> scrolls in the Windows app.
  main.style.overflowY = "auto";
  const touch = (type: string, y: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { touches: type === "touchend" ? [] : [{ clientX: 50, clientY: y }] });
    act(() => { main.dispatchEvent(event); });
  };
  touch("touchstart", 100);
  touch("touchmove", 160);
  touch("touchend", 160);
  expect(homeRequests()).toBe(1);

  touch("touchstart", 100);
  touch("touchmove", 400);
  touch("touchend", 400);
  expect((await screen.findAllByText("Second answer")).length).toBeGreaterThan(0);
  expect(homeRequests()).toBe(2);
});
