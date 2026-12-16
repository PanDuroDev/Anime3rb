import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startTooltips } from "./tooltips";

let stop: () => void;
const over = (selector: string) => document.querySelector(selector)!.dispatchEvent(new Event("pointerover", { bubbles: true }));
const tip = () => document.querySelector<HTMLElement>(".tooltip:not([hidden])");

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `
    <button id="mute" title="Mute (M)"><svg></svg></button>
    <button id="like" aria-label="Add to Liked"><svg></svg></button>
    <button id="text" aria-label="Play all">Play</button>
    <iframe id="frame" title="Video player"></iframe>`;
  stop = startTooltips();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

it("shows a title in the app's own tooltip and gives it back afterwards", () => {
  const button = document.querySelector("#mute")!;
  over("#mute svg");
  expect(button.hasAttribute("title")).toBe(false);
  expect(button.getAttribute("aria-label")).toBe("Mute (M)");
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(700);
  expect(tip()!.querySelector("span")!.textContent).toBe("Mute");
  expect(tip()!.querySelector("kbd")!.textContent).toBe("M");
  over("#text");
  expect(tip()).toBeNull();
  expect(button.getAttribute("title")).toBe("Mute (M)");
  expect(button.hasAttribute("aria-label")).toBe(false);
});

it("follows a title that changes under the pointer", async () => {
  const button = document.querySelector("#mute")!;
  over("#mute");
  vi.advanceTimersByTime(700);
  button.setAttribute("title", "Unmute (M)");
  await Promise.resolve();
  expect(tip()!.querySelector("span")!.textContent).toBe("Unmute");
  expect(button.hasAttribute("title")).toBe(false);
});

it("names icon buttons, and leaves buttons with words and frames alone", () => {
  over("#like");
  vi.advanceTimersByTime(700);
  expect(tip()!.textContent).toBe("Add to Liked");
  for (const other of ["#text", "#frame"]) {
    over(other);
    vi.advanceTimersByTime(700);
    expect(tip()).toBeNull();
  }
});
