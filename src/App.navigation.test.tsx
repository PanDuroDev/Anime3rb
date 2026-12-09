import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { removeProgress, saveProgress } from "./lib/api";
import { readAutoNextPreference } from "./lib/auto-next";
import type { Anime, Card, Home } from "./lib/api";
import App from "./App";
import { act, render, screen, userEvent, waitFor, within } from "./test/test-utils";

vi.mock("./components/Img", () => ({
  Img: ({ src }: { src?: string }) => <span data-testid="poster" aria-hidden="true">{src}</span>,
}));

vi.mock("./components/Player", () => ({
  default: () => <div data-testid="player">Mock player</div>,
}));

vi.mock("./components/UpdateBanner", () => ({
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

function configureRequests() {
  mockInvoke.mockImplementation(async (command, args) => {
    if (command === "home") return homeFixture as never;
    if (command === "search") return [card] as never;
    if (command === "browse_filters") return { genres: [], types: [] } as never;
    if (command === "browse") return { items: [card], sortOptions: [], selectedSort: null, ascending: null } as never;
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

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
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
  expect(within(header).getByRole("button", { name: "Anime3rb home" })).toBeTruthy();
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
  expect(within(menu).getByRole("menuitem", { name: "Add account" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Account settings" })).toBeTruthy();
  const switchItem = within(menu).getByRole("menuitem", { name: "Switch profile" });
  const addItem = within(menu).getByRole("menuitem", { name: "Add account" });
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

  await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
  await screen.findByRole("heading", { name: "Navigation Fixture" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
});

it("restores Search and Anime state through Watch and Android Back", async () => {
  configureRequests();
  const android = configureAndroidBack();
  const user = userEvent.setup();

  try {
    render(<App />);
    await screen.findByRole("heading", { name: "Latest Episodes" });
    await waitFor(() => expect(android.getHandler()).toBeDefined());

    const search = screen.getByRole("textbox", { name: "Search" });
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
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveProperty(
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
  removeProgress(savedUrl);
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
    removeProgress(savedUrl);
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

  const toggle = screen.getByRole("switch", { name: "Auto Next" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await user.click(toggle);
  expect(readAutoNextPreference()).toBe(true);

  await selectMenuDestination(user, "History");
  expect(await screen.findByRole("heading", { name: "Watch history" })).toBeTruthy();
  await selectMenuDestination(user, "Settings");
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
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

it("hides global search on Settings, Anime details, and Watch while keeping it on catalog screens", async () => {
  configureRequests();
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("search", { name: "Anime search" })).toBeTruthy();

  await selectMenuDestination(user, "Settings");
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.queryByRole("search", { name: "Anime search" })).toBeNull();

  await selectMenuDestination(user, "Home");
  expect(await screen.findByRole("search", { name: "Anime search" })).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Navigation Fixture" }));
  expect(await screen.findByRole("heading", { name: "Navigation Fixture" })).toBeTruthy();
  expect(screen.queryByRole("search", { name: "Anime search" })).toBeNull();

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
