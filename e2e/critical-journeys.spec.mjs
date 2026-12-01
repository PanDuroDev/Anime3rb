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
      window.__ANIME3RB_E2E_ERRORS__ = [];
      window.addEventListener("error", (event) => {
        window.__ANIME3RB_E2E_ERRORS__.push(
          event.error?.stack || event.message || "Unknown window error",
        );
      });
      window.addEventListener("unhandledrejection", (event) => {
        const reason = event.reason;
        window.__ANIME3RB_E2E_ERRORS__.push(
          reason?.stack || String(reason ?? "Unknown unhandled rejection"),
        );
      });
      const originalConsoleError = console.error.bind(console);
      console.error = (...args) => {
        window.__ANIME3RB_E2E_ERRORS__.push(args.map(String).join(" "));
        originalConsoleError(...args);
      };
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

      await runStep("fullscreen expands the player surface across the viewport", async () => {
        await $('button[aria-label="Fullscreen"]').click();
        await browser.waitUntil(
          async () => (await $(".player").getAttribute("class")).includes("is-native-fullscreen"),
          {
            timeout: 5_000,
            interval: 100,
            timeoutMsg: "Expected the player fullscreen surface to activate.",
          },
        );

        const bounds = await browser.execute(() => {
          const player = document.querySelector(".player");
          if (!player) return null;
          const rect = player.getBoundingClientRect();
          const style = getComputedStyle(player);
          return {
            isFullscreenElement: document.fullscreenElement === player,
            matchesFullscreenPseudoClass: player.matches(":fullscreen"),
            position: style.position,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
          };
        });

        assert.ok(bounds, "The video player should remain mounted in fullscreen.");
        assert.equal(bounds.isFullscreenElement, true, "The player itself should own browser fullscreen.");
        assert.equal(bounds.matchesFullscreenPseudoClass, true, "The player must enter the browser's actual :fullscreen state.");
        assert.equal(bounds.position, "fixed");
        assert.ok(Math.abs(bounds.left) <= 1, "The player should start at the viewport's left edge.");
        assert.ok(Math.abs(bounds.top) <= 1, "The player should start at the viewport's top edge.");
        assert.ok(Math.abs(bounds.width - bounds.viewportWidth) <= 1, "The player should cover the viewport width.");
        assert.ok(Math.abs(bounds.height - bounds.viewportHeight) <= 1, "The player should cover the viewport height.");

        const scrollState = await browser.execute(() => {
          const probe = document.createElement("div");
          probe.dataset.fullscreenScrollProbe = "true";
          probe.style.cssText = "height:300vh;width:1px;visibility:hidden;pointer-events:none";
          document.body.append(probe);
          window.scrollTo(0, 0);
          return {
            htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
            bodyOverflowY: getComputedStyle(document.body).overflowY,
            htmlScrollbarWidth: getComputedStyle(document.documentElement).scrollbarWidth,
            scrollRange: document.documentElement.scrollHeight - document.documentElement.clientHeight,
            scrollY: window.scrollY,
          };
        });

        assert.equal(scrollState.htmlOverflowY, "hidden", "The document root must not remain scrollable in fullscreen.");
        assert.equal(scrollState.bodyOverflowY, "hidden", "The body must not remain scrollable in fullscreen.");
        assert.equal(scrollState.htmlScrollbarWidth, "none", "The root scrollbar must be hidden in fullscreen.");
        assert.ok(scrollState.scrollRange > 0, "The fixture must have enough content to expose accidental scrolling.");

        await browser.performActions([{
          type: "wheel",
          id: "fullscreen-scroll-check",
          actions: [{ type: "scroll", x: 20, y: 20, deltaX: 0, deltaY: 600, duration: 150 }],
        }]);
        await browser.releaseActions();
        await browser.pause(100);
        assert.equal(
          await browser.execute(() => window.scrollY),
          scrollState.scrollY,
          "Mouse-wheel input must not scroll the document while the player is fullscreen.",
        );

        // Leave fullscreen before testing the rest of the Watch-page navigation.
        await $('button[aria-label="Fullscreen"]').click();
        await browser.waitUntil(
          async () => browser.execute(() => document.fullscreenElement === null),
          { timeout: 5_000, interval: 100, timeoutMsg: "Expected the player to exit fullscreen." },
        );

        await browser.waitUntil(
          async () => browser.execute(() =>
            !document.documentElement.hasAttribute("data-anime3rb-player-fullscreen") &&
            !document.body.hasAttribute("data-anime3rb-player-fullscreen")
          ),
          { timeout: 5_000, interval: 100, timeoutMsg: "Expected document scroll locking to be released." },
        );
        await browser.execute(() => window.scrollTo(0, 300));
        await browser.waitUntil(
          async () => browser.execute(() => window.scrollY > 0),
          { timeout: 5_000, interval: 100, timeoutMsg: "Expected document scrolling to work again after fullscreen." },
        );
        await browser.execute(() => {
          window.scrollTo(0, 0);
          document.querySelector("[data-fullscreen-scroll-probe]")?.remove();
        });
      });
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

  it("applies RTL to app surfaces while preserving the player's LTR direction", async () => {
    const directions = await browser.execute(() => {
      const app = document.querySelector(".app");
      if (!app) return null;

      document.documentElement.dir = "rtl";
      const appDirection = getComputedStyle(app).direction;

      const playerProbe = document.createElement("div");
      playerProbe.className = "player";
      app.append(playerProbe);
      const playerDirection = getComputedStyle(playerProbe).direction;
      playerProbe.remove();

      const bannerProbe = document.createElement("div");
      bannerProbe.className = "update-banner";
      app.append(bannerProbe);
      const rtlBannerLeft = getComputedStyle(bannerProbe).left;
      bannerProbe.remove();

      const themeProbe = document.createElement("div");
      themeProbe.className = "theme-option";
      app.append(themeProbe);
      const themeTextAlignment = getComputedStyle(themeProbe).textAlign;
      themeProbe.remove();

      const paginationProbe = document.createElement("button");
      paginationProbe.className = "episode-page-arrow is-previous";
      const paginationIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      paginationProbe.append(paginationIcon);
      app.append(paginationProbe);
      const rtlPreviousArrowTransform = getComputedStyle(paginationIcon).transform;
      paginationProbe.remove();

      const watchBarProbe = document.createElement("div");
      watchBarProbe.className = "watch-bar";
      const backProbe = document.createElement("button");
      backProbe.className = "back";
      const backIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      backProbe.append(backIcon);
      watchBarProbe.append(backProbe);
      app.append(watchBarProbe);
      const rtlBackArrowTransform = getComputedStyle(backIcon).transform;
      watchBarProbe.remove();

      document.documentElement.dir = "ltr";
      return {
        appDirection, playerDirection, rtlBannerLeft, themeTextAlignment,
        rtlPreviousArrowTransform, rtlBackArrowTransform,
      };
    });

    assert.deepEqual(directions, {
      appDirection: "rtl",
      playerDirection: "ltr",
      rtlBannerLeft: "18px",
      themeTextAlignment: "start",
      rtlPreviousArrowTransform: "none",
      rtlBackArrowTransform: "none",
    });
  });
});
