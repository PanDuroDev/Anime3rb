import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const cardsCss = readFileSync("src/styles/ui/cards.css", "utf8");
const catalogCss = readFileSync("src/styles/pages/catalog.css", "utf8");
const favoritesCss = readFileSync("src/styles/pages/favorites.css", "utf8");
const animeCss = readFileSync("src/styles/pages/anime.css", "utf8");
const foundationCss = readFileSync("src/styles/base/foundation.css", "utf8");
const appStyles = readFileSync("src/styles.css", "utf8");

function ruleBody(stylesheet: string, selector: string): string {
  const selectorIndex = stylesheet.indexOf(selector);
  expect(selectorIndex, `Missing CSS selector: ${selector}`).toBeGreaterThanOrEqual(0);

  const openBrace = stylesheet.indexOf("{", selectorIndex);
  const closeBrace = stylesheet.indexOf("}", openBrace);
  expect(openBrace).toBeGreaterThan(selectorIndex);
  expect(closeBrace).toBeGreaterThan(openBrace);

  return stylesheet.slice(openBrace + 1, closeBrace);
}

function expectMediaRadius(stylesheet: string, selector: string) {
  expect(ruleBody(stylesheet, selector)).toContain(
    "border-radius: var(--radius-media);"
  );
}

describe("catalogue and Anime details corner contracts", () => {
  it("uses the macOS/iOS corner scale: 10px media, 8px controls, 12px cards", () => {
    expect(foundationCss).toContain("--radius-media: 10px;");
    expect(foundationCss).toContain("--radius-control: 8px;");
    expect(foundationCss).toContain("--radius-card: 12px;");
  });

  it("rounds episode-count badges on Home, catalogue, Favorites, and Related anime", () => {
    expectMediaRadius(catalogCss, ".home-page .poster-caption > .badge,");
    expectMediaRadius(catalogCss, ".catalog-page .poster-caption > .badge,");
    expectMediaRadius(catalogCss, ".favorites-page .poster-caption > .badge,");
    expectMediaRadius(catalogCss, ".related-anime .poster-caption > .badge");
  });

  it("rounds catalogue watchlist and favorite actions without changing their behavior", () => {
    expectMediaRadius(cardsCss, ".catalog-watchlist,");
    expectMediaRadius(catalogCss, ".home-page .rail-remove,");
    expectMediaRadius(catalogCss, ".home-page .favorite-toggle,");
    expectMediaRadius(favoritesCss, ".favorites-page .catalog-card .card-favorite");
  });

  it("rounds Anime details metadata and all three hero actions", () => {
    expectMediaRadius(animeCss, ".meta > span:first-child");
    expectMediaRadius(animeCss, ".genre");
    expectMediaRadius(animeCss, ".anime-actions .primary,");
    expectMediaRadius(favoritesCss, ".anime-actions .anime-favorite");
  });

  it("keeps the final catalogue stylesheet after Favorites in the cascade", () => {
    const favoritesImport = appStyles.indexOf('@import "./styles/pages/favorites.css";');
    const catalogueImport = appStyles.indexOf('@import "./styles/pages/catalog.css";');

    expect(favoritesImport).toBeGreaterThanOrEqual(0);
    expect(catalogueImport).toBeGreaterThan(favoritesImport);
  });
});
