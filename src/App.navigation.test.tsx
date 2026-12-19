import { fireEvent } from "@testing-library/react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { removeProgress, saveProgress } from "./lib/api";
import { createAccount, signInToAccount, signOut } from "./lib/accounts";
import * as musicPlayer from "./lib/music-player";
import { readAutoNextPreference } from "./lib/auto-next";
import { BACK_DISMISSAL_PRIORITY, createBackDismissalStack } from "./lib/navigation-history";
import type { Anime, Card, Home } from "./lib/api";
import App from "./App";
import { act, render, screen, userEvent, waitFor, within } from "./test/test-utils";

vi.mock("./components/Img", () => ({
  Img: ({ src }: { src?: string }) => <span data-testid="poster" aria-hidden="true">{src}</span>,
}));

vi.mock("./components/player/Player", () => ({
  default: () => <div data-testid="player">Mock player</div>,
}));

vi.mock("./components/update/UpdateBanner", () => ({
  default: () => null,
}));

const mockInvoke = vi.mocked(invoke);
const mockIsTauri = vi.mocked(isTauri);
const mockOnBackButtonPress = vi.mocked(onBackButtonPress);
const mockExit = vi.mocked(exit);
const mockGetCurrent = vi.mocked(getCurrent);
const mockOnOpenUrl = vi.mocked(onOpenUrl);
const animeUrl = "https://anime3rb.com/titles/navigation-fixture";
const episodeUrl = (number: number) => `https://anime3rb.com/episode/navigation-fixture/${number}`;

const card: Card = {
  name: "Navigation Fixture",
  url: animeUrl,
  image: "navigation-poster.webp",
};

const homeFixture: Home = {
  rails: [
    { title: "Latest Episodes", items: [card] },
  ],
};

function animeFixture(): Anime {
  return {
    name: "Navigation Fixture",
    url: animeUrl,
    image: "navigation-poster.webp",
    description: "Navigation history fixture",
    genres: [],
    episodes: Array.from({ length: 26 }, (_, index) => ({
      number: index + 1,
      name: `Episode ${index + 1}`,
      url: episodeUrl(index + 1),
    })),
  };
}

function seriesAnimeFixture(): Anime {
  const seriesUrl = "https://anime3rb.com/titles/series-navigation-fixture";
  const makeSeason = (seasonNumber: number) => Array.from({ length: 26 }, (_, index) => ({
    id: `series-navigation-fixture:season:${seasonNumber}:episode:${index + 1}`,
    number: index + 1,
    seasonNumber,
    name: `Season ${seasonNumber} Episode ${index + 1}`,
    url: `${seriesUrl}/season/${seasonNumber}/episode/${index + 1}`,
  }));
  const firstSeason = makeSeason(1);
  const secondSeason = makeSeason(2);
  return {
    ...animeFixture(),
    name: "Series Navigation Fixture",
    url: seriesUrl,
    kind: "series",
    episodes: [...firstSeason, ...secondSeason],
    seasons: [
      { id: "season-1", number: 1, title: "Season 1", episodes: firstSeason },
      { id: "season-2", number: 2, title: "Season 2", episodes: secondSeason },
    ],
  };
}

function configureRequests() {
  mockInvoke.mockImplementation(async (command, args) => {
    if (command === "home") return homeFixture as never;
    if (command === "search") return [card] as never;
    if (command === "browse_filters") return { genres: [], types: [] } as never;
    if (command === "browse") return { items: [card], sortOptions: [{ value: "rate", label: "Rating" }], selectedSort: null, ascending: false } as never;
    if (command === "anime") return animeFixture() as never;
    if (command === "filler_classifications") return {} as never;
    throw new Error(`Unexpected Tauri command in navigation test: ${command} ${JSON.stringify(args)}`);
  });
}

async function selectMenuDestination(
  user: ReturnType<typeof userEvent.setup>,
  destination: string,
) {
  await user.click(screen.getByRole("button", { name: "Open navigation" }));
  const dialog = screen.getByRole("dialog", { name: "App navigation" });
  await user.click(within(dialog).getByRole("button", { name: destination }));
}

function configureAndroidBack() {
  const originalUserAgent = navigator.userAgent;
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
  });
  mockIsTauri.mockReturnValue(true);

  let handler: ((payload: { canGoBack: boolean }) => void) | undefined;
  const unregister = vi.fn().mockResolvedValue(undefined);
  mockOnBackButtonPress.mockImplementation(async (callback) => {
    handler = callback;
    return { unregister } as never;
  });

  return {
    getHandler: () => handler,
    unregister,
    restoreUserAgent: () => {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: originalUserAgent,
      });
    },
  };
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  // The width where the page menu is a drawer, without sidebar or tab bar.
  setViewport(800, 768);
  mockGetCurrent.mockResolvedValue(null);
  mockOnOpenUrl.mockResolvedValue(vi.fn());
});

it("provides the shared page menu and keeps it in the header", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  const skipLink = screen.getByRole("link", { name: "Skip to main content" });
  expect(skipLink.getAttribute("href")).toBe("#main-content");
  expect(screen.getByRole("main").getAttribute("tabindex")).toBe("-1");

  await user.tab();
  expect(document.activeElement).toBe(skipLink);

  await user.click(screen.getByRole("button", { name: "Open navigation" }));
  const navigationDialog = screen.getByRole("dialog", { name: "App navigation" });
  expect(within(navigationDialog).getByRole("navigation", { name: "App pages" })).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("search", { name: "Anime search" })).toBeTruthy();
});

it("keeps the app menu as the only page navigation in the shared header", async () => {
  configureRequests();
  render(<App />);

  const header = document.querySelector(".topbar") as HTMLElement;
  expect(within(header).getByRole("button", { name: "Kurogane home" })).toBeTruthy();
  expect(within(header).getByRole("button", { name: "Open navigation" })).toBeTruthy();
  expect(header.querySelector(".topnav")).toBeNull();
});

it("opens an accessible account menu beside the app menu and restores focus on Escape", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  const trigger = screen.getByRole("button", { name: "Account menu" });
  await user.click(trigger);
  const menu = screen.getByRole("menu", { name: "Account menu" });
  expect(within(menu).getByText("Guest profile")).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Switch profile" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Create account" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Account settings" })).toBeTruthy();
  const switchItem = within(menu).getByRole("menuitem", { name: "Switch profile" });
  const addItem = within(menu).getByRole("menuitem", { name: "Create account" });
  expect(document.activeElement).toBe(switchItem);
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(addItem);
  await user.keyboard("{ArrowUp}");
  expect(document.activeElement).toBe(switchItem);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu", { name: "Account menu" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("opens a direct sign-in route and navigates to sign-up without putting credentials in the URL", async () => {
  configureRequests();
  window.history.replaceState(null, "", "/signin");
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Create a new account" }));
  expect(await screen.findByRole("heading", { name: "Create an account" })).toBeTruthy();
  expect(window.location.pathname).toBe("/signup");
  expect(window.location.search).toBe("");
});

it("moves focus to the main landmark after card navigation", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });

  await user.click((await screen.findAllByRole("button", { name: "Navigation Fixture" }))[0]);
  await screen.findByRole("heading", { name: "Navigation Fixture" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
});

// A long flow: about 2.5s alone, so the default 5s runs out on a busy machine.
it("restores Search and Anime state through Watch and Android Back", { timeout: 15_000 }, async () => {
  configureRequests();
  const android = configureAndroidBack();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    const search = screen.getByRole("combobox", { name: "Search" });
    await user.type(search, "Navigation Fixture");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", {
      name: "Results for “Navigation Fixture”",
    })).toBeTruthy();
    await screen.findByRole("button", { name: "Navigation Fixture" });

    await screen.findByRole("button", { name: "Navigation Fixture" });
    await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
    expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();

    const episodeSearch = screen.getByRole("searchbox", {
      name: "Search episodes by number or title",
    });
    await user.type(episodeSearch, "2");
    await user.click(screen.getByRole("button", { name: "Play episode 1" }));
    expect(await screen.findByTestId("player")).toBeTruthy();

    const watchBar = screen.getByRole("heading", { name: "Episode 1" }).closest(".watch-bar");
    expect(watchBar).not.toBeNull();
    await user.click(within(watchBar as HTMLElement).getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Episode 2" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Back to anime" }));
    expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
    expect(screen.queryByTestId("player")).toBeNull();
    expect(screen.getByRole("searchbox", {
      name: "Search episodes by number or title",
    })).toHaveProperty("value", "2");

    const restoredEpisodeSearch = screen.getByRole("searchbox", {
      name: "Search episodes by number or title",
    });
    await user.clear(restoredEpisodeSearch);
    await user.click(await screen.findByRole("button", { name: "Next episodes" }));
    expect(screen.getByLabelText("Episodes 26 to 26 of 26")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Episode 26/ }));
    expect(await screen.findByRole("heading", { name: "Episode 26" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back to anime" }));
    expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
    expect(screen.getByLabelText("Episodes 26 to 26 of 26")).toBeTruthy();

    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(await screen.findByRole("heading", {
      name: "Results for “Navigation Fixture”",
    })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Search" })).toHaveProperty(
      "value",
      "Navigation Fixture",
    );

    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();

    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(mockExit).toHaveBeenCalledTimes(1);
  } finally {
    android.restoreUserAgent();
  }
});

it("restores the Browse page after opening an anime", async () => {
  configureRequests();
  const android = configureAndroidBack();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    await selectMenuDestination(user, "Browse");
    expect(await screen.findByText("Page 1")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(false);
    });
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
    expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();

    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(await screen.findByText("Page 2")).toBeTruthy();
  } finally {
    android.restoreUserAgent();
  }
});


it("restores Browse sort direction and page after opening an anime", { timeout: 15_000 }, async () => {
  configureRequests();
  const android = configureAndroidBack();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await selectMenuDestination(user, "Browse");
    expect(await screen.findByText("Page 1")).toBeTruthy();

    const sort = screen.getByRole("combobox", { name: "Sort by" });
    await user.click(sort);
    await user.click(screen.getByRole("option", { name: "Rating" }));
    await waitFor(() => expect(window.location.search).toContain("sort=rate"));

    const direction = screen.getByRole("checkbox", { name: "Sort ascending" });
    expect(direction).toHaveProperty("checked", false);
    await user.click(direction);
    await waitFor(() => expect(window.location.search).toContain("ascending=true"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next page" })).toHaveProperty("disabled", false));

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
    expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();

    await waitFor(() => expect(android.getHandler()).toBeDefined());
    await act(async () => android.getHandler()?.({ canGoBack: false }));

    expect(await screen.findByText("Page 2")).toBeTruthy();
    expect(window.location.search).toContain("sort=rate");
    expect(window.location.search).toContain("ascending=true");
    expect(screen.getByRole("checkbox", { name: "Sort ascending" })).toHaveProperty("checked", true);
    expect(screen.getByRole("combobox", { name: "Sort by" }).textContent).toContain("Rating");
  } finally {
    android.restoreUserAgent();
  }
});

it("clears the previous profile's route and search when switching profiles", async () => {
  configureRequests();
  await createAccount({ id: "profile-a", displayName: "Profile A" });
  await createAccount({ id: "profile-b", displayName: "Profile B" });
  const stopMusic = vi.spyOn(musicPlayer, "stopMusic");
  const user = userEvent.setup();

  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });
  const search = screen.getByRole("combobox", { name: "Search" });
  await user.type(search, "Navigation Fixture");
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "Results for “Navigation Fixture”" })).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();

  const previousProfileHistory = window.history.state;
  await act(async () => { await signInToAccount("profile-a"); });
  expect(stopMusic).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(window.location.pathname).toBe("/");
  expect(screen.getByRole("combobox", { name: "Search" })).toHaveProperty("value", "");

  window.history.pushState(previousProfileHistory, "", "/anime/navigation-fixture");
  await act(async () => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: previousProfileHistory }));
  });
  expect(window.location.pathname).toBe("/");
  expect(screen.getByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
});

it("keeps the chosen season when resetting its episode page and returning from Watch", async () => {
  configureRequests();
  const defaultInvoke = mockInvoke.getMockImplementation();
  if (!defaultInvoke) throw new Error("Navigation test requests were not configured.");
  mockInvoke.mockImplementation(async (command, args) =>
    command === "anime" ? seriesAnimeFixture() as never : defaultInvoke(command, args)
  );
  window.history.replaceState(null, "", "/provider/anime3rb/series/anime3rb%3Aseries-navigation-fixture");
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Series Navigation Fixture" })).toBeTruthy();
  expect(screen.getByLabelText("Episodes 1 to 25 of 26")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Next episodes" }));
  expect(screen.getByLabelText("Episodes 26 to 26 of 26")).toBeTruthy();
  await user.click(screen.getByRole("combobox", { name: "Select season" }));
  await user.click(screen.getByRole("option", { name: "Season 2" }));

  expect(window.location.search).toContain("season=2");
  expect(screen.getByLabelText("Episodes 1 to 25 of 26")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Select season" }).textContent).toContain("Season 2");

  await user.click(screen.getByRole("button", { name: "Play episode 1" }));
  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(window.location.search).toContain("season=2");
  await user.click(screen.getByRole("button", { name: "Back to anime" }));

  expect(await screen.findByRole("heading", { name: "Series Navigation Fixture" })).toBeTruthy();
  expect(window.location.search).toContain("season=2");
  expect(screen.getByRole("combobox", { name: "Select season" }).textContent).toContain("Season 2");
});

it("unregisters the Android Back listener when the app unmounts", async () => {
  configureRequests();
  const android = configureAndroidBack();

  try {
    const app = render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    app.unmount();
    await waitFor(() => expect(android.unregister).toHaveBeenCalledTimes(1));
  } finally {
    android.restoreUserAgent();
  }
});

it("does not issue duplicate exits for repeated root Back presses", async () => {
  configureRequests();
  const android = configureAndroidBack();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    await act(async () => {
      android.getHandler()?.({ canGoBack: false });
      android.getHandler()?.({ canGoBack: false });
    });

    expect(mockExit).toHaveBeenCalledTimes(1);
  } finally {
    android.restoreUserAgent();
  }
});


it("adopts an unknown browser history entry tagged for the same profile after reload", async () => {
  configureRequests();
  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });

  const currentState = window.history.state as Record<string, unknown>;
  const navigationKey = Object.keys(currentState).find((key) => key.includes("NavigationId"));
  expect(navigationKey).toBeTruthy();
  const restoredState = { ...currentState, [navigationKey as string]: 90_001 };
  window.history.pushState(restoredState, "", "/settings");
  await act(async () => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: restoredState }));
  });

  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(window.location.pathname).toBe("/settings");
});

it("shows an in-app error for an unregistered provider deep link", async () => {
  window.history.replaceState(null, "", "/provider/missing-source/movie/missing-source%3Afilm");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Provider unavailable" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("missing-source");
  expect(window.location.pathname).toBe("/provider/missing-source/movie/missing-source%3Afilm");
});

it("opens a provider-aware anime route and retains its canonical URL", async () => {
  configureRequests();
  window.history.replaceState(null, "", "/provider/anime3rb/anime/anime3rb%3Anavigation-fixture");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/anime/anime3rb%3Anavigation-fixture");
});

it("opens direct Anime URLs and synchronizes browser Back and Forward", async () => {
  configureRequests();
  const user = userEvent.setup();

  window.history.replaceState(null, "", "/anime/navigation-fixture");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/anime/anime3rb%3Anavigation-fixture");

  await user.click(screen.getByRole("button", { name: "Play episode 1" }));
  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/episode/anime3rb%3Anavigation-fixture/1");

  window.history.back();
  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(screen.queryByTestId("player")).toBeNull();

  window.history.forward();
  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/episode/anime3rb%3Anavigation-fixture/1");
});

it("handles incoming custom-scheme deep links while the app is running", async () => {
  configureRequests();
  let openUrlHandler: ((urls: string[]) => void) | undefined;
  mockOnOpenUrl.mockImplementation(async (handler) => {
    openUrlHandler = handler;
    return () => undefined;
  });

  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });
  await waitFor(() => expect(openUrlHandler).toBeDefined());

  await act(async () => {
    openUrlHandler?.(["anime3rb://watch/navigation-fixture/7"]);
  });

  expect(await screen.findByRole("heading", { name: "Episode 7" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/episode/anime3rb%3Anavigation-fixture/7");
});


it("returns to anime when a Watch deep link has no previous in-app entry", async () => {
  configureRequests();

  window.history.replaceState(null, "", "/watch/navigation-fixture/4");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Episode 4" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Back to anime" }));

  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(window.location.pathname).toBe("/provider/anime3rb/anime/anime3rb%3Anavigation-fixture");
  expect(screen.queryByTestId("player")).toBeNull();
});

it("opens a saved History episode at its exact playback route", async () => {
  configureRequests();
  const savedUrl = episodeUrl(12);
  removeProgress([savedUrl]);
  saveProgress({
    url: savedUrl,
    name: "Episode 12",
    anime: "Navigation Fixture",
    image: "navigation-poster.webp",
    time: 120,
    duration: 1200,
    at: Date.now(),
  });
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await selectMenuDestination(user, "History");
    expect(await screen.findByRole("heading", { name: "Watch history" })).toBeTruthy();

    await user.click(await screen.findByRole("button", {
      name: "Open Episode 12 from Navigation Fixture",
    }));
    expect(await screen.findByRole("heading", { name: "Episode 12" })).toBeTruthy();
    expect(window.location.pathname).toBe("/provider/anime3rb/episode/anime3rb%3Anavigation-fixture/12");
  } finally {
    removeProgress([savedUrl]);
  }
});


it("opens the dedicated Settings destination from the main navigation", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  await selectMenuDestination(user, "Settings");

  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(window.location.pathname).toBe("/settings");
  await user.click(screen.getByRole("button", { name: "Open navigation" }));
  const navigationDialog = screen.getByRole("dialog", { name: "App navigation" });
  expect(within(navigationDialog).getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("true");
});

it("opens the release schedule from the shared page menu", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  await selectMenuDestination(user, "Schedule");

  expect(await screen.findByRole("heading", { name: "Upcoming releases" })).toBeTruthy();
  expect(window.location.pathname).toBe("/schedule");

  await user.click(screen.getByRole("button", { name: "Open navigation" }));
  const navigationDialog = screen.getByRole("dialog", { name: "App navigation" });
  expect(within(navigationDialog).getByRole("button", { name: "Schedule" }).getAttribute("aria-current"))
    .toBe("page");
});

it("opens Favorites from the main navigation", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  await selectMenuDestination(user, "Favorites");

  expect(await screen.findByRole("heading", { name: "No favorites yet" })).toBeTruthy();
  expect(window.location.pathname).toBe("/favorites");
});

it("opens Settings as its own route and restores the persisted Auto Next choice", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });

  await selectMenuDestination(user, "Settings");
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(window.location.pathname).toBe("/settings");

  const toggle = screen.getByRole("switch", { name: "Auto-play next episode" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await user.click(toggle);
  expect(readAutoNextPreference()).toBe(true);

  await selectMenuDestination(user, "History");
  expect(await screen.findByRole("heading", { name: "Watch history" })).toBeTruthy();
  await selectMenuDestination(user, "Settings");
  expect(screen.getByRole("switch", { name: "Auto-play next episode" }).getAttribute("aria-checked")).toBe("true");
});


it("opens an accessible shared app navigation drawer and restores trigger focus after Escape", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  const trigger = screen.getByRole("button", { name: "Open navigation" });
  await user.click(trigger);

  const dialog = screen.getByRole("dialog", { name: "App navigation" });
  const homeLink = within(dialog).getByRole("button", { name: "Home" });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(document.activeElement).toBe(homeLink);
  expect(document.body.style.overflow).toBe("hidden");

  await user.keyboard("{Escape}");

  expect(screen.queryByRole("dialog", { name: "App navigation" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(document.body.style.overflow).toBe("");
});

it("closes the app drawer when a destination is selected", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Open navigation" }));
  const dialog = screen.getByRole("dialog", { name: "App navigation" });
  await user.click(within(dialog).getByRole("button", { name: "Settings" }));

  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(window.location.pathname).toBe("/settings");
  expect(screen.queryByRole("dialog", { name: "App navigation" })).toBeNull();
});

it("keeps global search on Settings and Anime details and hides it only on Watch", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("search", { name: "Anime search" })).toBeTruthy();

  await selectMenuDestination(user, "Settings");
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("search", { name: "Anime search" })).toBeTruthy();

  await selectMenuDestination(user, "Home");
  expect(await screen.findByRole("search", { name: "Anime search" })).toBeTruthy();
  await user.click((await screen.findAllByRole("button", { name: "Navigation Fixture" }))[0]);
  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(screen.getByRole("search", { name: "Anime search" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Play episode 1" }));
  expect(await screen.findByRole("heading", { name: "Episode 1" })).toBeTruthy();
  expect(screen.queryByRole("search", { name: "Anime search" })).toBeNull();
});

it("uses Android Back to close the app drawer before navigating or exiting", async () => {
  configureRequests();
  const android = configureAndroidBack();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    const trigger = screen.getByRole("button", { name: "Open navigation" });
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "App navigation" })).toBeTruthy();

    await act(async () => android.getHandler()?.({ canGoBack: false }));

    expect(screen.queryByRole("dialog", { name: "App navigation" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    expect(mockExit).not.toHaveBeenCalled();
  } finally {
    android.restoreUserAgent();
  }
});

it("switches the shell immediately above and below the 1120, 832, and 720 thresholds", async () => {
  configureRequests();
  const cases = [
    [1440, 900, "desktop"],
    [1120, 900, "desktop"],
    [1119, 900, "rail"],
    [832, 900, "rail"],
    [831, 900, "tablet"],
    [721, 900, "tablet"],
    [720, 900, "phone"],
    [360, 800, "phone"],
  ] as const;

  for (const [width, height, shell] of cases) {
    setViewport(width, height);
    const { unmount } = render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });

    const app = document.querySelector(".app") as HTMLElement;
    expect(app.dataset.shell, `${width}x${height}`).toBe(shell);
    expect(document.querySelector(".app-sidebar") !== null, `${width}x${height}`)
      .toBe(shell === "desktop" || shell === "rail");
    expect(screen.queryByRole("navigation", { name: "Primary" }) !== null, `${width}x${height}`)
      .toBe(shell === "phone");
    unmount();
  }
});

it("keeps window controls in the full-width header at both rail target sizes", async () => {
  configureRequests();

  for (const [width, height] of [[1119, 900], [901, 700]] as const) {
    setViewport(width, height);
    const appView = render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });

    const app = document.querySelector(".app") as HTMLElement;
    const header = document.querySelector(".topbar") as HTMLElement;
    expect(app.dataset.shell, `${width}x${height}`).toBe("rail");
    expect(header.querySelector(".window-controls"), `${width}x${height}`).not.toBeNull();
    expect(document.querySelector(".window-chrome .window-controls"), `${width}x${height}`).not.toBeNull();
    expect(document.querySelector(".app-sidebar"), `${width}x${height}`).not.toBeNull();

    appView.unmount();
  }
});

it("uses the overlay drawer instead of the rail on a short viewport", async () => {
  configureRequests();
  setViewport(1000, 480);

  const first = render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });
  expect((document.querySelector(".app") as HTMLElement).dataset.shell).toBe("tablet");
  expect(document.querySelector(".app-sidebar")).toBeNull();
  first.unmount();

  setViewport(1000, 481);
  const second = render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });
  expect((document.querySelector(".app") as HTMLElement).dataset.shell).toBe("rail");
  expect(document.querySelector(".app-sidebar")).not.toBeNull();
  second.unmount();

  setViewport(720, 400);
  render(<App />);
  await screen.findByRole("heading", { name: "Latest Episodes" });
  expect((document.querySelector(".app") as HTMLElement).dataset.shell).toBe("phone");
  expect(screen.getByRole("navigation", { name: "Primary" })).toBeTruthy();
});

it("preserves the current route and focus while resizing across shell thresholds", async () => {
  configureRequests();
  setViewport(1440, 900);
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  await user.click(screen.getByRole("button", { name: "Browse" }));
  expect(await screen.findByRole("heading", { name: "All anime" })).toBeTruthy();
  expect(window.location.pathname).toBe("/browse");

  const brand = screen.getByRole("button", { name: "Kurogane home" });
  brand.focus();
  expect(document.activeElement).toBe(brand);

  for (const [width, height] of [[720, 900], [831, 900], [1119, 900], [1280, 900]] as const) {
    setViewport(width, height);
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(window.location.pathname, `${width}x${height}`).toBe("/browse");
    expect(screen.getByRole("heading", { name: "All anime" })).toBeTruthy();
    expect(document.activeElement, `${width}x${height}`).toBe(brand);
  }
});

it("keeps phone primary entries to Home, Browse, Music, Schedule, and a non-navigating Library group", async () => {
  configureRequests();
  setViewport(390, 844);
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  expect((document.querySelector(".app") as HTMLElement).dataset.phoneNav).toBe("true");
  const bottomNav = screen.getByRole("navigation", { name: "Primary" });
  expect(within(bottomNav).getAllByRole("button").map((button) => button.textContent))
    .toEqual(["Home", "Browse", "Music", "Schedule", "Library"]);

  const historyLength = window.history.length;
  await user.click(within(bottomNav).getByRole("button", { name: "Library" }));

  const libraryMenu = screen.getByRole("menu", { name: "Library" });
  expect(window.location.pathname).toBe("/");
  expect(window.history.length).toBe(historyLength);
  expect(screen.getByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(document.activeElement).toBe(within(libraryMenu).getByRole("menuitem", { name: "History" }));

  await user.click(within(libraryMenu).getByRole("menuitem", { name: "History" }));
  expect(await screen.findByRole("heading", { name: "Watch history" })).toBeTruthy();
  expect(window.location.pathname).toBe("/history");
  expect(screen.queryByRole("menu", { name: "Library" })).toBeNull();
  expect(
    within(screen.getByRole("navigation", { name: "Primary" }))
      .getByRole("button", { name: "Library" })
      .getAttribute("aria-current"),
  ).toBe("page");
});

it("keeps Settings reachable from the phone account menu", async () => {
  configureRequests();
  setViewport(390, 844);
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Latest Episodes" });
  expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Account menu" }));
  await user.click(
    within(screen.getByRole("menu", { name: "Account menu" }))
      .getByRole("menuitem", { name: "Settings" }),
  );

  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(window.location.pathname).toBe("/settings");
  // Opened from another page: only Back, without tab bar, search or account.
  expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
  expect((document.querySelector(".app") as HTMLElement).dataset.phoneNav).toBe("false");
  for (const name of ["Open navigation", "Account menu", "Kurogane home"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  expect(screen.queryByRole("search")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Primary" })).toBeTruthy();
});

it.each([
  ["/", true, true],
  ["/browse", true, true],
  ["/schedule", true, false],
  ["/history", true, false],
  ["/favorites", true, false],
  ["/watchlist", true, false],
  ["/downloads", true, false],
  ["/settings", false, false],
  ["/account", false, false],
  ["/signin", false, false],
])("shows the right bars on phones at %s", async (path, tabBar, search) => {
  configureRequests();
  setViewport(390, 844);
  window.history.replaceState(null, "", path);
  render(<App />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByRole("navigation", { name: "Primary" }) !== null).toBe(tabBar);
  expect(screen.queryByRole("search", { name: "Anime search" }) !== null).toBe(search);
});

it("keeps a way back on phones when an episode cannot be loaded", async () => {
  configureRequests();
  setViewport(390, 844);
  window.history.replaceState(null, "", "/watch/navigation-fixture/999");
  render(<App />);
  expect(await screen.findByText("Episode not found.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
});

it.each([
  ["/", true, true],
  ["/settings", true, true],
  ["/watch/navigation-fixture/1", false, true],
  ["/signin", false, false],
  ["/profiles", false, false],
])("shows the sidebar on wide windows except for full-screen tasks at %s", async (path, sidebar, account) => {
  configureRequests();
  setViewport(1440, 900);
  window.history.replaceState(null, "", path);
  render(<App />);
  await act(async () => { await Promise.resolve(); });
  expect(document.querySelector(".app-sidebar") !== null).toBe(sidebar);
  expect(screen.queryByRole("button", { name: "Account menu" }) !== null).toBe(account);
  // The drawer button stands in for a missing sidebar, never beside one.
  expect(screen.queryByRole("button", { name: "Open navigation" }) !== null).toBe(!sidebar && account);
  expect(document.querySelector(".topbar .window-controls")).not.toBeNull();
  // Pages with nothing but the window buttons have no bar behind them.
  expect(document.querySelector(".app")!.getAttribute("data-topbar")).toBe(account ? null : "buttons");
});

it("turns the top bar to glass only while the page is scrolled", async () => {
  configureRequests();
  window.history.replaceState(null, "", "/settings");
  render(<App />);
  await act(async () => { await Promise.resolve(); });
  const main = document.getElementById("main-content")!;
  const root = document.documentElement;
  expect(root.hasAttribute("data-scrolled")).toBe(false);

  main.scrollTop = 120;
  fireEvent.scroll(main);
  expect(root.hasAttribute("data-scrolled")).toBe(true);

  main.scrollTop = 0;
  fireEvent.scroll(main);
  expect(root.hasAttribute("data-scrolled")).toBe(false);

  // A list inside the page that scrolls by itself is not the page.
  const list = main.appendChild(document.createElement("div"));
  list.scrollTop = 80;
  fireEvent.scroll(list);
  expect(root.hasAttribute("data-scrolled")).toBe(false);
  list.remove();
});

it("leads Home from a page that was opened directly", async () => {
  configureRequests();
  setViewport(390, 844);
  window.history.replaceState(null, "", "/settings");
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Back" }));
  expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  expect(window.location.pathname).toBe("/");
});


it("dismisses the highest-priority open layer before lower overlays", () => {
  const stack = createBackDismissalStack();
  const dismissed: string[] = [];
  stack.register(() => dismissed.push("account"), BACK_DISMISSAL_PRIORITY.accountMenu);
  stack.register(() => dismissed.push("now-playing"), BACK_DISMISSAL_PRIORITY.nowPlaying);
  stack.register(() => dismissed.push("player"), BACK_DISMISSAL_PRIORITY.playerFullscreen);

  expect(stack.dismissTopmost()).toBe(true);
  expect(dismissed).toEqual(["player"]);
  expect(stack.dismissTopmost()).toBe(true);
  expect(dismissed).toEqual(["player", "now-playing"]);
  expect(stack.dismissTopmost()).toBe(true);
  expect(dismissed).toEqual(["player", "now-playing", "account"]);
  expect(stack.dismissTopmost()).toBe(false);
});

it("closes the account menu before Android Back changes the page", async () => {
  configureRequests();
  setViewport(390, 844);
  const android = configureAndroidBack();
  mockExit.mockClear();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("menu", { name: "Account menu" })).toBeTruthy();
    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(screen.queryByRole("menu", { name: "Account menu" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    expect(mockExit).not.toHaveBeenCalled();
  } finally {
    android.restoreUserAgent();
  }
});

it("replaces phone bottom-tab entries instead of walking through them with Back", async () => {
  configureRequests();
  setViewport(390, 844);
  const android = configureAndroidBack();
  mockExit.mockClear();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());
    const bottomNav = screen.getByRole("navigation", { name: "Primary" });
    await user.click(within(bottomNav).getByRole("button", { name: "Browse" }));
    expect(await screen.findByRole("heading", { name: "All anime" })).toBeTruthy();
    await user.click(within(bottomNav).getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    await user.click(within(bottomNav).getByRole("button", { name: "Browse" }));
    expect(await screen.findByRole("heading", { name: "All anime" })).toBeTruthy();
    await user.click(within(bottomNav).getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(mockExit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
  } finally {
    android.restoreUserAgent();
  }
});

it("replaces the profile picker and sign-in route after a profile is opened", async () => {
  configureRequests();
  setViewport(390, 844);
  const account = await createAccount({
    displayName: "Back Test Profile",
    email: "back-test@example.com",
    password: "back-test-password",
    confirmPassword: "back-test-password",
  });
  signOut();
  window.history.replaceState(null, "", "/profiles");
  const android = configureAndroidBack();
  mockExit.mockClear();
  const user = userEvent.setup();

  try {
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Back Test Profile profile, password required" }));
    expect(await screen.findByRole("heading", { name: "Sign in as Back Test Profile" })).toBeTruthy();
    await user.type(screen.getByLabelText("Password"), "back-test-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    await waitFor(() => expect(android.getHandler()).toBeDefined());
    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(mockExit).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/");
  } finally {
    android.restoreUserAgent();
  }
});

it("replaces the profile picker with Home after account creation", async () => {
  configureRequests();
  setViewport(390, 844);
  window.history.replaceState(null, "", "/profiles");
  const android = configureAndroidBack();
  mockExit.mockClear();
  const user = userEvent.setup();

  try {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Create an account" })).toBeTruthy();
    await user.type(screen.getByLabelText("Display name"), "New Back Profile");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("heading", { name: "Latest Episodes" })).toBeTruthy();
    await waitFor(() => expect(android.getHandler()).toBeDefined());
    await act(async () => android.getHandler()?.({ canGoBack: false }));
    expect(mockExit).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/");
  } finally {
    android.restoreUserAgent();
  }
});
