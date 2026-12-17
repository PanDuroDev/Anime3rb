import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { SungWords, sungShare, wholeWords } from "./SungWords";

const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });
const filled = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>(".sung-part")].map((part) => part.style.getPropertyValue("--sung"));

it("fills each word over its own time", () => {
  const words = [word("to", 0, 400), word("night ", 400, 1400), word("we", 1400, 2000)];
  let now = 900;
  const line = () => <SungWords words={words} clock={() => now} running={false} />;
  const { container, rerender } = render(line());
  expect(container.textContent).toBe("tonight we");
  // Two syllables, one written word.
  expect(container.querySelectorAll(".sung-word")).toHaveLength(2);
  expect(filled(container)).toEqual(["106.0%", "50.0%", "-6.0%"]);
  expect(container.querySelectorAll(".is-sung")).toHaveLength(1);
  now = 100; // Seeking back empties them again.
  rerender(line());
  expect(filled(container)).toEqual(["22.0%", "-6.0%", "-6.0%"]);
});

it("fills Arabic from the right and lets Japanese wrap", () => {
  const { container } = render(<SungWords words={[word("نور ", 0, 1), word("baby", 1, 2)]} clock={() => 0} running={false} />);
  expect(container.querySelector(".sung.is-rtl")).not.toBeNull();
  expect([...container.querySelectorAll(".sung-part")].map((part) => part.classList.contains("is-rtl"))).toEqual([true, false]);
  expect(wholeWords([word("強", 0, 1), word("く", 1, 2), word("ba", 2, 3), word("by", 3, 4)]).map((group) => group.length)).toEqual([1, 1, 2]);
});

it("never divides by a word of no length", () => {
  expect(sungShare(word("a", 5, 5), 4)).toBe(0);
  expect(sungShare(word("a", 5, 5), 6)).toBe(1);
});
