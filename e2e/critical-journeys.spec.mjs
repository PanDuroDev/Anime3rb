import assert from "node:assert/strict";
import {
  animeFixture,
  browseFixture,
  episodeFixture,
  homeFixture,
  searchFixture,
} from "./fixtures.mjs";

const runStep = async (name, action) => {
  try {
    return await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error("Journey step failed: " + name + ". " + message, { cause: error });
  }
};

const waitForText = async (selector, expected, timeout = 20_000) => {
  const element = $(selector);
  await browser.waitUntil(
    async () => {
      if (!(await element.isExisting()) || !(await element.isDisplayed())) return false;
      return (await element.getText()).includes(expected);
    },
    {
      timeout,
      interval: 100,
      timeoutMsg: "Expected " + selector + " to contain: " + expected,
    },
  );
};

describe("critical Anime3rb renderer journeys", () => {
  let homeMock;
  let searchMock;
  let browseMock;
  let browseFiltersMock;
  let animeMock;
  let fillerMock;
  let episodeMock;
  let updaterMock;

  before(async () => {
    // Register all native-command mocks before React is allowed to mount.
    homeMock = await browser.tauri.mock("home");
    searchMock = await browser.tauri.mock("search");
    browseMock = await browser.tauri.mock("browse");
    browseFiltersMock = await browser.tauri.mock("browse_filters");
    animeMock = await browser.tauri.mock("anime");
    fillerMock = await browser.tauri.mock("filler_classifications");
    episodeMock = await browser.tauri.mock("episode");
    updaterMock = await browser.tauri.mock("plugin:updater|check");

    await homeMock.mockResolvedValue(homeFixture);
    await searchMock.mockResolvedValue(searchFixture);
    await searchMock.mockRejectedValueOnce(new Error("Fixture search failure"));
    await browseMock.mockResolvedValue(browseFixture);
    await browseFiltersMock.mockResolvedValue({ genres: [], types: [] });
    await animeMock.mockResolvedValue(animeFixture);
    await fillerMock.mockResolvedValue({});
    await episodeMock.mockResolvedValue(episodeFixture);
    await updaterMock.mockResolvedValue(null);

    await browser.execute(() => {
      // Prevent the desktop-only ambient WebView from being requested in browser mode.
      window.localStorage.setItem("a3:cinematic-light", "off");
      window.__ANIME3RB_E2E_READY__ = true;
    });
  });

  it("launches, searches with recovery, opens an episode, returns, and browses", async () => {
    await runStep("launch Home and render the catalog", async () => {
      await waitForText(".rail h2", "Trending");
    });

    await runStep("search, display the controlled failure, and recover with Retry", async () => {
      const searchInput = $('input[aria-label="Search"]');
      await searchInput.setValue("Fixture");
      await searchInput.addValue("\uE007");

      await waitForText(".state-error h2", "Unable to load this content");
      assert.equal(await $(".state-error p").getText(), "Fixture search failure");

      await $('button.retry-button').click();
      await waitForText(".results .section-head h1", "Results for");
      await $(".results button.card").waitForDisplayed();
    });

    await runStep("open anime details and start episode 1", async () => {
      await $(".results button.card").click();
      await waitForText(".anime-info h1", animeFixture.name);
      await $('button.primary').click();

      await waitForText(".watch-bar h1", "Episode 1");
      await $(".watch-main video").waitForExist();
    });

    await runStep("return from Watch to anime details", async () => {
      await $('button[aria-label="Back to anime"]').click();
      await waitForText(".anime-info h1", animeFixture.name);
    });

    await runStep("open Browse and select an anime result", async () => {
      await $(".brand").click();
      await waitForText(".rail h2", "Trending");
      await $('button[aria-label="Open navigation"]').click();
      const navigationMenu = $('[role="dialog"][aria-label="App navigation"]');
      await navigationMenu.waitForDisplayed();
      await navigationMenu.$('.navigation-menu-links button:nth-of-type(2)').click();
      await waitForText(".results .section-head h1", "All anime");
      await $(".results button.card").waitForDisplayed();
      await $(".results button.card").click();
      await waitForText(".anime-info h1", animeFixture.name);
    });

    await homeMock.update();
    await searchMock.update();
    await browseMock.update();
    await browseFiltersMock.update();
    await animeMock.update();
    await episodeMock.update();

    assert.equal(homeMock.mock.calls.length, 1, "The Home screen should load once on launch.");
    assert.equal(searchMock.mock.calls.length, 2, "Search should fail once and succeed on retry.");
    assert.deepEqual(searchMock.mock.calls[0][0], { query: "Fixture" });
    assert.deepEqual(browseMock.mock.calls[0][0], { page: 1, genre: null, catalogType: null, sortValue: null, ascending: null });
    assert.equal(animeMock.mock.calls[0][0].url, animeFixture.url);
    assert.equal(episodeMock.mock.calls[0][0].url, animeFixture.episodes[0].url);
  });
});
