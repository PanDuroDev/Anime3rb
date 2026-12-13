import { describe, expect, it } from "vitest";
import { avatarPosterChoices, posterDataUrlToFile } from "./avatar-posters";

describe("avatarPosterChoices", () => {
  it("keeps unique remote posters in order and prefers the anime title", () => {
    const choices = avatarPosterChoices([
      [{ image: "https://img.example/a.jpg", name: "Alpha" }, { image: "data:image/png;base64,AAAA", name: "Inline" }],
      [
        { image: "https://img.example/a.jpg", name: "Episode 1", anime: "Alpha" },
        { image: "https://img.example/b.jpg", name: "Episode 3", anime: "Beta" },
        { image: "", name: "Empty" },
      ],
    ]);
    expect(choices).toEqual([
      { image: "https://img.example/a.jpg", name: "Alpha" },
      { image: "https://img.example/b.jpg", name: "Beta" },
    ]);
  });

  it("stops at the limit", () => {
    const list = Array.from({ length: 30 }, (_, index) => ({ image: `https://img.example/${index}.jpg`, name: `${index}` }));
    expect(avatarPosterChoices([list], 5)).toHaveLength(5);
  });
});

describe("posterDataUrlToFile", () => {
  it("turns a proxied data URL into a typed file", async () => {
    const file = await posterDataUrlToFile(`data:image/jpeg;base64,${btoa("jpeg-bytes")}`, "Cowboy: Bebop!");
    expect(file.type).toBe("image/jpeg");
    expect(file.name).toBe("Cowboy-Bebop-.jpg");
    expect(await file.text()).toBe("jpeg-bytes");
  });

  it("rejects anything that is not an image data URL", async () => {
    await expect(posterDataUrlToFile("<html>", "x")).rejects.toThrow("could not be loaded");
  });
});
