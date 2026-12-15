import { describe, expect, it } from "vitest";
import type { Card } from "./api";
import { foldTitleText, groupCard, groupSearchResults, titleSignature } from "./search-grouping";

const card = (name: string, url: string, extra: Partial<Card> = {}): Card => ({ name, url, image: `${url}.jpg`, ...extra });

describe("titleSignature", () => {
  it("drops type labels, release words and quality tags around a title", () => {
    expect(titleSignature("فيلم The Dark Knight 2008 مترجم اون لاين")).toEqual({
      key: "the dark knight", year: 2008, season: null, episode: null, dubbed: false,
    });
    expect(titleSignature("The Dark Knight (2008) 1080p WEB-DL").key).toBe("the dark knight");
    expect(titleSignature("The Dark Knight").key).toBe("the dark knight");
  });

  it("reads seasons written in English and Arabic, with digits or ordinals", () => {
    expect(titleSignature("Attack on Titan Season 2").season).toBe(2);
    expect(titleSignature("Attack on Titan 2nd Season").season).toBe(2);
    expect(titleSignature("Attack on Titan S02").season).toBe(2);
    expect(titleSignature("مسلسل Attack on Titan الموسم الثاني مترجم")).toMatchObject({ key: "attack on titan", season: 2 });
    expect(titleSignature("باب الحارة الجزء ١٠")).toMatchObject({ key: "باب الحاره", season: 10 });
    expect(titleSignature("هجوم العمالقة الموسم الأول")).toMatchObject({ key: "هجوم العمالقه", season: 1 });
  });

  it("folds Arabic spelling variants, diacritics and Latin accents", () => {
    expect(titleSignature("أكاديميّة").key).toBe(titleSignature("اكاديميه").key);
    expect(titleSignature("الهيـــبة").key).toBe(titleSignature("الهيبه").key);
    expect(titleSignature("Pokémon").key).toBe("pokemon");
    expect(foldTitleText("Hell’s Kitchen: USA!")).toBe("hells kitchen usa");
  });

  it("compares a mixed-script title by its Latin words", () => {
    expect(titleSignature("انمي Naruto الحلقة 220")).toMatchObject({ key: "naruto", episode: 220 });
    expect(titleSignature("ناروتو شيبودن").key).toBe("ناروتو شيبودن");
  });

  it("keeps dubbing, episodes and a title that is only a year apart", () => {
    expect(titleSignature("ون بيس مدبلج")).toMatchObject({ key: "ون بيس", dubbed: true });
    expect(titleSignature("Naruto", 5).episode).toBe(5);
    expect(titleSignature("1917")).toMatchObject({ key: "1917", year: null });
  });
});

describe("groupSearchResults", () => {
  it("puts one title found on several providers into one group", () => {
    const groups = groupSearchResults([
      { providerId: "akwam", cards: [card("The Dark Knight", "https://akwam.ss/movie/1")] },
      { providerId: "arabseed", cards: [card("فيلم The Dark Knight 2008 مترجم", "https://myseed.tv/the-dark-knight/")] },
      { providerId: "topcinema", cards: [card("The Dark Knight Rises", "https://topcineema.com/rises/")] },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].options.map((option) => option.providerId)).toEqual(["akwam", "arabseed"]);
    expect(groups[0].signature.year).toBe(2008);
    expect(groups[1].options.map((option) => option.providerId)).toEqual(["topcinema"]);
  });

  it("keeps different years, seasons, episodes and dubs apart", () => {
    const groups = groupSearchResults([
      { providerId: "a", cards: [card("Dune 1984", "a1"), card("Naruto Season 1", "a2"), card("Naruto", "a3", { episode: 4 }), card("ون بيس", "a4")] },
      { providerId: "b", cards: [card("Dune 2021", "b1"), card("Naruto Season 2", "b2"), card("Naruto", "b3", { episode: 5 }), card("ون بيس مدبلج", "b4")] },
    ]);
    expect(groups).toHaveLength(8);
    expect(groups.every((group) => group.options.length === 1)).toBe(true);
  });

  it("never puts two cards of the same provider in one group", () => {
    const groups = groupSearchResults([
      { providerId: "a", cards: [card("Naruto", "a1"), card("NARUTO", "a2")] },
      { providerId: "b", cards: [card("naruto", "b1")] },
    ]);
    expect(groups.map((group) => group.options.map((option) => option.card.url))).toEqual([["a1", "b1"], ["a2"]]);
  });

  it("lets a title without a year join one that has it, but not two different years", () => {
    const groups = groupSearchResults([
      { providerId: "a", cards: [card("Dune 2021", "a1"), card("Dune 1984", "a2")] },
      { providerId: "b", cards: [card("Dune", "b1")] },
    ]);
    expect(groups.map((group) => group.options.map((option) => option.card.url))).toEqual([["a1", "b1"], ["a2"]]);
  });

  it("orders groups by each provider's ranking read side by side", () => {
    const groups = groupSearchResults([
      { providerId: "a", cards: [card("One", "a1"), card("Two", "a2"), card("Three", "a3")] },
      { providerId: "b", cards: [card("Four", "b1"), card("Two", "b2")] },
    ]);
    expect(groups.map((group) => group.primary.card.name)).toEqual(["One", "Four", "Two", "Three"]);
  });

  it("puts titles naming the query first when providers are mixed, but keeps one provider's order", () => {
    const mixed = groupSearchResults([
      { providerId: "a", cards: [card("One Last Order", "a1"), card("One Piece Film Red", "a2")] },
      { providerId: "b", cards: [card("One Punch Man", "b1"), card("One Piece", "b2")] },
    ], { query: "one piece" });
    expect(mixed.map((group) => group.primary.card.name)).toEqual(["One Piece Film Red", "One Piece", "One Last Order", "One Punch Man"]);

    const single = groupSearchResults([
      { providerId: "a", cards: [card("One Last Order", "a1"), card("One Piece", "a2")] },
    ], { query: "one piece" });
    expect(single.map((group) => group.primary.card.name)).toEqual(["One Last Order", "One Piece"]);
  });

  it("opens the preferred provider's card first and borrows a poster when the primary has none", () => {
    const [group] = groupSearchResults([
      { providerId: "a", cards: [card("Naruto", "a1")] },
      { providerId: "b", cards: [card("Naruto", "b1", { image: "" })] },
    ], { preferredProvider: "b" });
    expect(group.primary.providerId).toBe("b");
    expect(group.options.map((option) => option.providerId)).toEqual(["b", "a"]);
    expect(groupCard(group)).toMatchObject({ url: "b1", image: "a1.jpg" });
  });

  it("never merges titles with no usable words", () => {
    const groups = groupSearchResults([
      { providerId: "a", cards: [card("فيلم مترجم", "a1")] },
      { providerId: "b", cards: [card("HD", "b1")] },
    ]);
    expect(groups).toHaveLength(2);
    expect(new Set(groups.map((group) => group.id)).size).toBe(2);
  });
});
