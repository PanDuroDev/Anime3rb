import { describe, expect, it } from "vitest";
import cardsCss from "./cards.css?raw";
import catalogCss from "./catalog.css?raw";
import favoritesCss from "./favorites.css?raw";
import animeCss from "./anime.css?raw";
import foundationCss from "./foundation.css?raw";
import appStyles from "../styles.css?raw";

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
  expect(ruleBody(stylesheet, selector)).toMatch(
    /border-radius:\\s*var\\(--radius-media\\);/
  );
}

describe("catalogue and Anime details corner contracts", () => {
  it("keeps the shared media radius at 8px without changing global square controls", () => {
    expect(foundationCss).toMatch(/--radius-media:\\s*8px;/);
    expect(foundationCss).toMatch(/--radius-control:\\s*0px;/);
  });

  it("rounds episode-count badges on Home, catalogue, Favorites, and Related anime", () => {
    expectMediaRadius(
      catalogCss,
      ".home-page .poster-caption > .badge,"
    );
  });

  it("rounds catalogue watchlist and favorite actions without changing their behavior", () => {
    expectMediaRadius(cardsCss, ".catalog-watchlist,\\n.rail-watchlist");
    expectMediaRadius(
      catalogCss,
      ".home-page .rail-remove,"
    );
    expectMediaRadius(
      catalogCss,
      ".home-page .favorite-toggle,"
    );
    expectMediaRadius(
      favoritesCss,
      ".favorites-page .catalog-card .card-favorite"
    );
  });

  it("rounds Anime details metadata and all three hero actions", () => {
    expectMediaRadius(animeCss, ".meta > span:first-child");
    expectMediaRadius(animeCss, ".genre");
    expectMediaRadius(animeCss, ".anime-actions .primary,");
    expectMediaRadius(favoritesCss, ".anime-actions .anime-favorite");
  });

  it("keeps the final catalogue stylesheet after Favorites in the cascade", () => {
    const favoritesImport = appStyles.indexOf('@import "./styles/favorites.css";');
    const catalogueImport = appStyles.indexOf('@import "./styles/catalog.css";');

    expect(favoritesImport).toBeGreaterThanOrEqual(0);
    expect(catalogueImport).toBeGreaterThan(favoritesImport);
  });
});
