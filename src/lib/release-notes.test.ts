import { expect, it } from "vitest";
import { parseReleaseNotes } from "./release-notes";

const flat = (notes: string) =>
  parseReleaseNotes(notes).map(({ kind, level, spans }) => [kind, level, spans.map((span) => span.text).join("")]);

it("reads headings, nested bullets, bold and links as plain text", () => {
  expect(flat("## New\r\n- **Video:** see [notes](https://x.test)\r\n  - `Skip` stays\r\n    in place\r\n\r\nBye <b>x</b>")).toEqual([
    ["heading", 0, "New"],
    ["item", 0, "Video: see notes"],
    ["item", 1, "Skip stays in place"],
    ["text", 0, "Bye <b>x</b>"],
  ]);
  expect(parseReleaseNotes("**Bold** rest")[0].spans).toEqual([{ text: "Bold", strong: true }, { text: " rest" }]);
  expect(parseReleaseNotes("")).toEqual([]);
});
