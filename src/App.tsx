import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import UpdateBanner from "./components/update/UpdateBanner";
import { WindowControls } from "./components/WindowControls";
import { Icon, type IconName } from "./ui/Icon";
import MusicSearchBox from "./components/music/MusicSearchBox";
import SearchBox from "./components/anime/SearchBox";
import { cleanSearchText } from "./lib/search-text";
import { IS_DESKTOP } from "./lib/ambient";
import { IS_IOS, IS_MACOS } from "./lib/platform";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "./lib/episode-url";
import {
  BACK_DISMISSAL_PRIORITY,
  backNavigation,
  canGoBack,
  dismissTopmostBackDismissal,
  createNavigationHistory,
  currentNavigation,
  pushNavigation,
  replaceNavigation,
  registerBackDismissal,
  type NavigationHistory,
} from "./lib/navigation-history";
import { parseRoute, providerUrlFromMediaId, serializeRoute, type AppRoute, type MusicRouteSource } from "./lib/routes";
import { MiniPlayer, NowPlaying } from "./components/music/MusicPlayer";
import { pauseMusic, stopMusic, setExpanded as setMusicExpanded, useMusicPlayer } from "./lib/music-player";
import { setYouTubeHidden } from "./lib/youtube-player";
import { startMusicIsland } from "./lib/music-island";
import { startAndroidMusic } from "./lib/android-music";
import { mediaIdentityFromUrl } from "./lib/media-identity";
import {
  enterPage, exits, pageScroller, restorePageScroll, scrollPageToTop, slideHighlight, type PageMove,
} from "./lib/motion";
import { startPressFeedback } from "./lib/press-feedback";
import { closePhoneKeyboard } from "./lib/phone-keyboard";
import type { MediaKind } from "./lib/providers";
import HomeScreen from "./screens/HomeScreen";
// Home and Who's watching? open first and stay in the main bundle. Every other
// screen (the watch page brings the player and hls.js) loads on first visit,
// so startup no longer parses one ~870 KB script.
const SearchScreen = lazy(() => import("./screens/SearchScreen"));
const BrowseScreen = lazy(() => import("./screens/BrowseScreen"));
const AnimeScreen = lazy(() => import("./screens/AnimeScreen"));
const WatchScreen = lazy(() => import("./screens/WatchScreen"));
const HistoryScreen = lazy(() => import("./screens/HistoryScreen"));
const WatchlistScreen = lazy(() => import("./screens/WatchlistScreen"));
const ScheduleScreen = lazy(() => import("./screens/ScheduleScreen"));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen"));
const FavoritesScreen = lazy(() => import("./screens/FavoritesScreen"));
const DownloadsScreen = lazy(() => import("./screens/DownloadsScreen"));
const MusicScreen = lazy(() => import("./screens/MusicScreen"));
import { startPullRefresh } from "./lib/pull-refresh";
import { expireAllRequests, runningRequests } from "./lib/request-cache";
import { useThemePreference } from "./lib/use-theme-preference";
import { reconcileProviderSelection } from "./lib/api";
import AccountScreen from "./screens/AccountScreen";
import StorageFullNotice from "./components/StorageFullNotice";
import SleepOverlay from "./components/player/SleepOverlay";
import { profileDetail, ProfileAvatarImage } from "./components/ProfileAvatar";
import { Button } from "./ui/Button";
import { EmptyState } from "./ui/EmptyState";
import { keepTabInside, useMenu } from "./ui/focus";
import appLogo from "../src-tauri/icons/128x128.png";
import {
  accountInitials,
  getAccountsStatus,
  getCurrentAccountId,
  isProfilePickerRequired,
  listLocalAccounts,
  signOut as signOutAccount,
  subscribeAccounts,
  sweepOrphanAssets,
  sweepOrphanProfileKeys,
} from "./lib/accounts";
import { startGoogleSync } from "./lib/google-sync";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string; draft: string; provider?: string }
  | { kind: "browse"; page: number; genre: string | null; catalogType: string | null; sort?: string | null; ascending?: boolean | null }
  | { kind: "anime"; url: string; episodeQuery: string; episodePage: number; providerId?: string; mediaId?: string; mediaKind?: MediaKind; seasonNumber?: number }
  | { kind: "watch"; url: string; number: number; seasonNumber?: number; providerId?: string; mediaId?: string }
  | { kind: "watch-media"; url: string; mediaId: string; providerId?: string }
  | { kind: "provider-not-found"; providerId: string; path: string }
  | { kind: "history" }
  | { kind: "music"; tab: "listen" | "search" | "library"; query?: string; source?: MusicRouteSource }
  | { kind: "watchlist" }
  | { kind: "downloads" }
  | { kind: "schedule" }
  | { kind: "favorites" }
  | { kind: "settings" }
  | { kind: "signin"; accountId?: string }
  | { kind: "signup" }
  | { kind: "profiles" }
  | { kind: "account" }
  | { kind: "not-found"; path: string };

type ShellMode = "desktop" | "rail" | "tablet" | "phone";

type NavigationDestination =
  | "home"
  | "browse"
  | "music"
  | "schedule"
  | "history"
  | "favorites"
  | "watchlist"
  | "downloads"
  | "settings";

type NavigationItem = {
  destination: NavigationDestination;
  label: string;
  icon: IconName;
};

const NAVIGATION_GROUPS: ReadonlyArray<{ label: string; items: ReadonlyArray<NavigationItem> }> = [
  {
    label: "Discover",
    items: [
      { destination: "home", label: "Home", icon: "home" },
      { destination: "browse", label: "Browse", icon: "compass" },
      { destination: "music", label: "Music", icon: "music" },
      { destination: "schedule", label: "Schedule", icon: "calendar" },
    ],
  },
  {
    label: "Library",
    items: [
      { destination: "history", label: "History", icon: "history" },
      { destination: "favorites", label: "Favorites", icon: "heart" },
      { destination: "watchlist", label: "Watchlist", icon: "bookmark" },
      { destination: "downloads", label: "Downloads", icon: "download" },
    ],
  },
  {
    label: "Preferences",
    items: [{ destination: "settings", label: "Settings", icon: "settings" }],
  },
];

const LIBRARY_DESTINATIONS: ReadonlyArray<NavigationItem> = [
  { destination: "history", label: "History", icon: "history" },
  { destination: "favorites", label: "Favorites", icon: "heart" },
  { destination: "watchlist", label: "Watchlist", icon: "bookmark" },
  { destination: "downloads", label: "Downloads", icon: "download" },
];

const PHONE_NAV_ITEMS: ReadonlyArray<NavigationItem> = [
  { destination: "home", label: "Home", icon: "home" },
  { destination: "browse", label: "Browse", icon: "compass" },
  { destination: "music", label: "Music", icon: "music" },
  { destination: "schedule", label: "Schedule", icon: "calendar" },
];

/**
 * Shell transitions are driven by the available app width (CSS px), not a
 * device label. A short viewport in the rail range uses the overlay drawer so
 * a wide, short phone/tablet window is never mistaken for a desktop sidebar.
 */
function shellModeFor(width: number, height: number): ShellMode {
  if (width <= 720) return "phone";
  if (height <= 480 && width < 1120) return "tablet";
  if (width >= 1120) return "desktop";
  if (width >= 832) return "rail";
  return "tablet";
}

function isNavigationDestination(kind: View["kind"]): boolean {
  return NAVIGATION_GROUPS.some((group) => group.items.some((item) => item.destination === kind));
}

function isLibraryDestination(kind: View["kind"]): boolean {
  return kind === "history" || kind === "favorites" || kind === "watchlist" || kind === "downloads";
}

/**
 * What surrounds a page on phones, like an iOS app:
 * - "tab": a main page, with the logo, the account picture and the tab bar.
 * - "page": opened from another page, with only a way back at the top.
 * - "task": takes the whole screen and has its own way out.
 */
type PhonePlace = "tab" | "page" | "task";

function phonePlaceOf(kind: View["kind"]): PhonePlace {
  switch (kind) {
    case "anime":
    case "settings":
    case "account":
      return "page";
    case "watch":
    case "watch-media":
    case "profiles":
    case "signin":
    case "signup":
      return "task";
    default:
      return "tab";
  }
}

/**
 * The search field looks for titles to watch (or songs, on Music). Phones show
 * it where that is what the page is for; wider windows have room for it
 * everywhere except full-screen tasks, the account and error pages.
 */
function showsSearch(kind: View["kind"], phone: boolean): boolean {
  if (phone) return kind === "home" || kind === "browse" || kind === "search" || kind === "music";
  return phonePlaceOf(kind) !== "task" && !["account", "provider-not-found", "not-found"].includes(kind);
}

/** How long the navigation drawer stays mounted for its closing slide. */
const NAVIGATION_MENU_LEAVE_MS = 200;
/** A short cross-fade when the page changes; episode changes keep the player steady. */
const isWatchKind = (kind: string) => kind === "watch" || kind === "watch-media";

const ROUTE_HISTORY_STATE_KEY = "__anime3rbNavigationId";
const ROUTE_HISTORY_ACCOUNT_KEY = "__kuroganeNavigationAccountId";

function viewFromRoute(route: AppRoute): View {
  switch (route.kind) {
    case "home":
      return { kind: "home" };
    case "search":
      return {
        kind: "search",
        query: route.query,
        draft: route.query,
        ...(route.provider ? { provider: route.provider } : {}),
      };
    case "browse":
      return {
        kind: "browse",
        page: route.page,
        genre: route.genre ?? null,
        catalogType: route.catalogType ?? null,
        sort: route.sort ?? null,
        ...(route.ascending !== undefined ? { ascending: route.ascending } : {}),
      };
    case "history":
      return { kind: "history" };
    case "watchlist":
      return { kind: "watchlist" };
    case "downloads":
      return { kind: "downloads" };
    case "schedule":
      return { kind: "schedule" };
    case "favorites":
      return { kind: "favorites" };
    case "settings":
      return { kind: "settings" };
    case "signin":
      return route.accountId
        ? { kind: "signin", accountId: route.accountId }
        : { kind: "signin" };
    case "signup":
      return { kind: "signup" };
    case "profiles":
      return { kind: "profiles" };
    case "account":
      return { kind: "account" };
    case "anime": {
      const identity = mediaIdentityFromUrl(route.url);
      return {
        kind: "anime",
        url: route.url,
        episodeQuery: "",
        episodePage: 1,
        providerId: identity.providerId,
        mediaId: identity.mediaId,
        mediaKind: "anime",
        ...(route.seasonNumber !== undefined ? { seasonNumber: route.seasonNumber } : {}),
      };
    }
    case "watch": {
      const identity = mediaIdentityFromUrl(route.url);
      return {
        kind: "watch",
        url: route.url,
        number: route.number,
        providerId: identity.providerId,
        mediaId: identity.mediaId,
        ...(route.seasonNumber !== undefined ? { seasonNumber: route.seasonNumber } : {}),
      };
    }
    case "watch-media": {
      const identity = mediaIdentityFromUrl(route.url);
      return {
        kind: "watch-media",
        url: route.url,
        mediaId: route.mediaId,
        providerId: identity.providerId,
      };
    }
    case "provider-work": {
      const url = providerUrlFromMediaId(route.providerId, route.mediaId);
      if (!url) {
        return {
          kind: "provider-not-found",
          providerId: route.providerId,
          path: serializeRoute(route) ?? "/",
        };
      }
      if (route.mediaKind === "movie") {
        return { kind: "watch-media", url, mediaId: route.mediaId, providerId: route.providerId };
      }
      return {
        kind: "anime",
        url,
        episodeQuery: "",
        episodePage: 1,
        providerId: route.providerId,
        mediaId: route.mediaId,
        mediaKind: route.mediaKind,
        ...(route.seasonNumber !== undefined ? { seasonNumber: route.seasonNumber } : {}),
      };
    }
    case "provider-episode": {
      const url = providerUrlFromMediaId(route.providerId, route.mediaId);
      if (!url) {
        return {
          kind: "provider-not-found",
          providerId: route.providerId,
          path: serializeRoute(route) ?? "/",
        };
      }
      return {
        kind: "watch",
        url,
        number: route.number,
        providerId: route.providerId,
        mediaId: route.mediaId,
        ...(route.seasonNumber !== undefined ? { seasonNumber: route.seasonNumber } : {}),
      };
    }
    case "provider-not-found":
      return route;
    case "music":
      return route;
    case "not-found":
      return route;
  }
}

function routeFromView(view: View): AppRoute {
  switch (view.kind) {
    case "home":
      return { kind: "home" };
    case "search":
      return { kind: "search", query: view.query, ...(view.provider ? { provider: view.provider } : {}) };
    case "music":
      return {
        kind: "music",
        tab: view.tab,
        ...(view.query ? { query: view.query } : {}),
        ...(view.source ? { source: view.source } : {}),
      };
    case "browse":
      return {
        kind: "browse",
        page: view.page,
        ...(view.genre ? { genre: view.genre } : {}),
        ...(view.catalogType ? { catalogType: view.catalogType } : {}),
        ...(view.sort ? { sort: view.sort } : {}),
        ...(view.ascending !== undefined ? { ascending: view.ascending } : {}),
      };
    case "history":
      return { kind: "history" };
    case "watchlist":
      return { kind: "watchlist" };
    case "downloads":
      return { kind: "downloads" };
    case "schedule":
      return { kind: "schedule" };
    case "favorites":
      return { kind: "favorites" };
    case "settings":
      return { kind: "settings" };
    case "signin":
      return view.accountId
        ? { kind: "signin", accountId: view.accountId }
        : { kind: "signin" };
    case "signup":
      return { kind: "signup" };
    case "profiles":
      return { kind: "profiles" };
    case "account":
      return { kind: "account" };
    case "anime":
      return view.providerId && view.mediaId
        ? {
            kind: "provider-work",
            providerId: view.providerId,
            mediaKind: view.mediaKind ?? "anime",
            mediaId: view.mediaId,
            ...(view.seasonNumber !== undefined ? { seasonNumber: view.seasonNumber } : {}),
          }
        : {
            kind: "anime",
            url: view.url,
            ...(view.seasonNumber !== undefined ? { seasonNumber: view.seasonNumber } : {}),
          };
    case "watch":
      return view.providerId && view.mediaId
        ? {
            kind: "provider-episode",
            providerId: view.providerId,
            mediaId: view.mediaId,
            number: view.number,
            ...(view.seasonNumber !== undefined ? { seasonNumber: view.seasonNumber } : {}),
          }
        : {
            kind: "watch",
            url: view.url,
            number: view.number,
            ...(view.seasonNumber !== undefined ? { seasonNumber: view.seasonNumber } : {}),
          };
    case "watch-media":
      return view.providerId
        ? {
            kind: "provider-work",
            providerId: view.providerId,
            mediaKind: "movie",
            mediaId: view.mediaId,
          }
        : { kind: "watch-media", url: view.url, mediaId: view.mediaId };
    case "provider-not-found":
      return view;
    case "not-found":
      return view;
  }
}

function routePath(view: View): string | null {
  return serializeRoute(routeFromView(view));
}

function readNavigationId(state: unknown): number | null {
  if (typeof state !== "object" || state === null || Array.isArray(state)) return null;
  const id = (state as Record<string, unknown>)[ROUTE_HISTORY_STATE_KEY];
  return typeof id === "number" && Number.isSafeInteger(id) && id >= 0 ? id : null;
}

function readNavigationAccountId(state: unknown): string | null {
  if (typeof state !== "object" || state === null || Array.isArray(state)) return null;
  const accountId = (state as Record<string, unknown>)[ROUTE_HISTORY_ACCOUNT_KEY];
  return typeof accountId === "string" && accountId.length > 0 ? accountId : null;
}

function stateWithNavigationId(state: unknown, id: number): Record<string, unknown> {
  const existing =
    typeof state === "object" && state !== null && !Array.isArray(state)
      ? (state as Record<string, unknown>)
      : {};
  return {
    ...existing,
    [ROUTE_HISTORY_STATE_KEY]: id,
    [ROUTE_HISTORY_ACCOUNT_KEY]: getCurrentAccountId(),
  };
}

/** Pages with content to load again. Not the player, Settings or sign-in, which would lose what the person is doing. */
const REFRESHABLE_PAGES: ReadonlySet<View["kind"]> = new Set([
  "home", "browse", "search", "anime", "music", "schedule", "history", "favorites", "watchlist", "downloads",
] as const);
/** A provider that never answers must not keep the refresh mark on screen. */
const REFRESH_LIMIT_MS = 12_000;

export default function App() {
  const { themePreference, resolvedTheme, setThemePreference } = useThemePreference();
  const initialNavigationId = readNavigationId(window.history.state) ?? 0;
  const [navigation, setNavigation] = useState<NavigationHistory<View>>(() => {
    const route = parseRoute(window.location.href);
    const initialView: View = route.kind === "home" && isProfilePickerRequired()
      ? { kind: "profiles" }
      : viewFromRoute(route);
    return createNavigationHistory<View>(initialView);
  });
  const navigationRef = useRef(navigation);
  const entryIdsRef = useRef<number[]>([initialNavigationId]);
  const nextEntryIdRef = useRef(initialNavigationId + 1);
  const exitRequested = useRef(false);
  const [query, setQuery] = useState("");
  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
  }));
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [accountRevision, setAccountRevision] = useState(0);
  const accountIdRef = useRef(getCurrentAccountId());
  const didSwitchAccountRef = useRef(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuToggleRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const attachAccountMenu = useCallback((node: HTMLDivElement | null) => {
    accountMenuRef.current = node;
    const leave = exits.menu(node);
    return () => { accountMenuRef.current = null; leave?.(); };
  }, []);
  const accountStatus = getAccountsStatus();
  const currentAccount = accountStatus.corrupt ? null : accountStatus.current;
  const [navigationMenuOpen, setNavigationMenuOpen] = useState(false);
  const navigationMenuOpenRef = useRef(false);
  // Keeps the drawer on screen for its closing slide; it is hidden from
  // assistive technology and inert while it leaves.
  const [navigationMenuLeaving, setNavigationMenuLeaving] = useState(false);
  const navigationMenuLeaveTimerRef = useRef<number | undefined>(undefined);
  const navigationMenuToggleRef = useRef<HTMLButtonElement>(null);
  const navigationMenuDialogRef = useRef<HTMLElement>(null);
  const restoreNavigationMenuFocusRef = useRef(true);
  const [libraryMenuOpen, setLibraryMenuOpen] = useState(false);
  const libraryMenuToggleRef = useRef<HTMLButtonElement>(null);
  const libraryMenuRef = useRef<HTMLDivElement>(null);
  const attachLibraryMenu = useCallback((node: HTMLDivElement | null) => {
    libraryMenuRef.current = node;
    const leave = exits.sink(node);
    return () => { libraryMenuRef.current = null; leave?.(); };
  }, []);
  const view = currentNavigation(navigation);
  const fullScreenTask = phonePlaceOf(view.kind) === "task";
  const windowShell = shellModeFor(viewportSize.width, viewportSize.height);
  // Watching, signing in and choosing a profile take the whole window: wide
  // windows drop the sidebar for them, as narrower ones always do.
  const shellMode = fullScreenTask && windowShell !== "phone" ? "tablet" : windowShell;
  // Signing in and choosing a profile need only the window buttons.
  const gate = fullScreenTask && !isWatchKind(view.kind);
  const phonePlace = shellMode === "phone" ? phonePlaceOf(view.kind) : null;
  const phoneNavVisible = phonePlace === "tab";
  // Narrow desktop windows keep the bar: it holds the window buttons and moves the window.
  const topbarVisible = !(gate || phonePlace === "task") || IS_DESKTOP;
  const mainRef = useRef<HTMLElement>(null);
  const pageMoveRef = useRef<PageMove>("tab");
  const leftScrollRef = useRef(new Map<number, number>());
  const scrollTargetRef = useRef<number | null>(null);
  const pageKey = `${view.kind}:${(routePath(view) ?? "").split("?")[0]}`;
  const lastPageRef = useRef({ key: pageKey, kind: view.kind as string });
  useLayoutEffect(() => {
    const last = lastPageRef.current;
    lastPageRef.current = { key: pageKey, kind: view.kind };
    if (last.key === pageKey || (isWatchKind(last.kind) && isWatchKind(view.kind))) return;
    const main = mainRef.current;
    if (main) return enterPage(main, pageMoveRef.current);
  }, [pageKey, view.kind]);
  // A new page starts at its top; Back and Forward return to where it was left.
  useLayoutEffect(() => {
    const top = scrollTargetRef.current;
    scrollTargetRef.current = null;
    if (top !== null) return restorePageScroll(top);
  }, [navigation]);
  useEffect(() => startPressFeedback(), []);
  // Pulling down from the top of a page builds it again with fresh answers.
  // Only the page: the window stays, so music and downloads carry on.
  const [pageRevision, setPageRevision] = useState(0);
  const canRefreshRef = useRef(false);
  canRefreshRef.current = REFRESHABLE_PAGES.has(view.kind) && !accountMenuOpen && !libraryMenuOpen && !navigationMenuOpen;
  useEffect(() => startPullRefresh({
    canPull: () => canRefreshRef.current,
    refresh: async () => {
      expireAllRequests();
      setPageRevision((revision) => revision + 1);
      // The new page asks for its content once it is on screen.
      await new Promise((resolve) => window.setTimeout(resolve, 60));
      await Promise.race([runningRequests(), new Promise((resolve) => window.setTimeout(resolve, REFRESH_LIMIT_MS))]);
    },
  }), []);
  // The highlight slides from the last selected page to the new one.
  const lastSidebarLinkRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const link = document.querySelector(".sidebar-link.is-active");
    slideHighlight(lastSidebarLinkRef.current, link);
    lastSidebarLinkRef.current = link;
  }, [view.kind]);
  useEffect(() => () => window.clearTimeout(navigationMenuLeaveTimerRef.current), []);
  const activeViewKey = view.kind === "watchlist"
    ? "watchlist"
    : view.kind === "downloads"
    ? "downloads"
    : view.kind === "schedule"
      ? "schedule"
      : view.kind === "favorites"
      ? "favorites"
      : view.kind === "watch"
    ? `watch:${view.providerId ?? ""}:${view.mediaId ?? view.url}:${view.number}:${view.seasonNumber ?? ""}`
    : view.kind === "watch-media"
      ? `watch-media:${view.providerId ?? ""}:${view.mediaId}`
      : view.kind === "anime"
      ? `anime:${view.providerId ?? ""}:${view.mediaId ?? view.url}`
      : view.kind === "search"
        ? `search:${view.provider ?? ""}:${view.query}`
        : view.kind === "browse"
          ? "browse:" + view.page + ":" + (view.genre ?? "") + ":" + (view.catalogType ?? "")
          : view.kind === "history"
            ? "history"
            : view.kind === "music"
            ? `music:${view.tab}`
            : view.kind === "settings"
              ? "settings"
              : view.kind === "signin"
                ? "signin:" + (view.accountId ?? "")
                : view.kind === "signup"
                  ? "signup"
                  : view.kind === "profiles"
                    ? "profiles"
                    : view.kind === "account"
                      ? "account"
                      : view.kind === "provider-not-found"
                        ? `provider-not-found:${view.providerId}:${view.path}`
                : view.kind === "not-found"
                  ? `not-found:${view.path}`
                  : "home";
  const previousViewKey = useRef(activeViewKey);

  useEffect(() => {
    const updateViewport = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", updateViewport);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  useEffect(() => {
    if (!IS_DESKTOP || !isTauri() || !/Windows/i.test(navigator.userAgent)) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const appWindow = getCurrentWindow();
    const syncMaximized = () => {
      void appWindow.isMaximized().then((maximized) => {
        if (active) setWindowMaximized(maximized);
      }).catch(() => {});
    };
    syncMaximized();
    void appWindow.onResized(syncMaximized).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    void reconcileProviderSelection();
  }, []);

  // The desktop Dynamic Island, shown while music plays with the app in the background.
  useEffect(() => startMusicIsland(), []);
  useEffect(() => startAndroidMusic(), []);

  useEffect(startGoogleSync, []);
  useEffect(() => subscribeAccounts(() => {
    const nextAccountId = getCurrentAccountId();
    if (nextAccountId !== accountIdRef.current) {
      accountIdRef.current = nextAccountId;
      didSwitchAccountRef.current = true;
      stopMusic();
      setQuery("");
      const nextEntryId = nextEntryIdRef.current++;
      const reset = createNavigationHistory<View>({ kind: "home" });
      navigationRef.current = reset;
      entryIdsRef.current = [nextEntryId];
      leftScrollRef.current.clear();
      scrollTargetRef.current = 0;
      pageMoveRef.current = "tab";
      window.history.replaceState(
        stateWithNavigationId(window.history.state, nextEntryId),
        "",
        "/",
      );
      setNavigation(reset);
    }
    setAccountRevision((value) => value + 1);
  }), []);

  useEffect(() => {
    sweepOrphanProfileKeys();
    void sweepOrphanAssets();
  }, []);

  useEffect(() => {
    if (previousViewKey.current === activeViewKey) return;
    previousViewKey.current = activeViewKey;
    // Typing in the music search opens its results: keep typing there.
    if (document.activeElement?.closest('form[aria-label="Music search"]')) return;
    mainRef.current?.focus({ preventScroll: true });
  }, [activeViewKey]);

  useMenu(accountMenuOpen, accountMenuRef, accountMenuToggleRef, () => setAccountMenuOpen(false));
  useMenu(libraryMenuOpen, libraryMenuRef, libraryMenuToggleRef, () => setLibraryMenuOpen(false));

  useEffect(() => {
    if (!accountMenuOpen) return;
    return registerBackDismissal(() => {
      setAccountMenuOpen(false);
      accountMenuToggleRef.current?.focus();
    }, BACK_DISMISSAL_PRIORITY.accountMenu);
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!libraryMenuOpen) return;
    return registerBackDismissal(() => {
      setLibraryMenuOpen(false);
      libraryMenuToggleRef.current?.focus();
    }, BACK_DISMISSAL_PRIORITY.libraryMenu);
  }, [libraryMenuOpen]);

  const closeNavigationMenu = useCallback((restoreFocus = true) => {
    restoreNavigationMenuFocusRef.current = restoreFocus;
    if (navigationMenuOpenRef.current) {
      setNavigationMenuLeaving(true);
      window.clearTimeout(navigationMenuLeaveTimerRef.current);
      navigationMenuLeaveTimerRef.current = window.setTimeout(() => setNavigationMenuLeaving(false), NAVIGATION_MENU_LEAVE_MS);
    }
    navigationMenuOpenRef.current = false;
    setNavigationMenuOpen(false);
  }, []);

  const openNavigationMenu = useCallback(() => {
    restoreNavigationMenuFocusRef.current = true;
    window.clearTimeout(navigationMenuLeaveTimerRef.current);
    setNavigationMenuLeaving(false);
    navigationMenuOpenRef.current = true;
    setNavigationMenuOpen(true);
  }, []);

  useEffect(() => {
    if (!navigationMenuOpen) return;
    return registerBackDismissal(() => closeNavigationMenu(true), BACK_DISMISSAL_PRIORITY.navigationMenu);
  }, [navigationMenuOpen, closeNavigationMenu]);

  useEffect(() => {
    if (!navigationMenuOpen) return;

    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    navigationMenuDialogRef.current
      ?.querySelector<HTMLElement>(".navigation-menu-link")
      ?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeNavigationMenu(true);
        return;
      }
      keepTabInside(event, navigationMenuDialogRef.current);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      if (restoreNavigationMenuFocusRef.current) {
        navigationMenuToggleRef.current?.focus();
      }
      restoreNavigationMenuFocusRef.current = true;
    };
  }, [navigationMenuOpen, closeNavigationMenu]);

  const commitNavigation = useCallback((next: NavigationHistory<View>, move: PageMove, restore = true) => {
    const current = navigationRef.current;
    if (next === current) return;
    pageMoveRef.current = move;
    const left = entryIdsRef.current[current.index];
    if (left !== undefined) leftScrollRef.current.set(left, pageScroller()?.scrollTop ?? 0);
    // Filters and page numbers replace the entry they are on and stay in place.
    if (next.index !== current.index) {
      const entered = entryIdsRef.current[next.index];
      scrollTargetRef.current = restore && entered !== undefined ? leftScrollRef.current.get(entered) ?? 0 : 0;
    } else if (!restore) scrollTargetRef.current = 0;
    if (navigationMenuOpenRef.current) closeNavigationMenu(false);
    navigationRef.current = next;
    setNavigation(next);
  }, [closeNavigationMenu]);

  const go = useCallback((
    next: View,
    operation: "push" | "replace" = "push",
  ) => {
    const current = navigationRef.current;
    const updated = operation === "replace"
      ? replaceNavigation(current, next)
      : pushNavigation(current, next);
    if (updated === current) return;

    let entryId: number;
    if (operation === "push") {
      entryId = nextEntryIdRef.current++;
      entryIdsRef.current = [
        ...entryIdsRef.current.slice(0, current.index + 1),
        entryId,
      ];
    } else {
      entryId = entryIdsRef.current[current.index] ?? nextEntryIdRef.current++;
      const ids = entryIdsRef.current.slice();
      ids[current.index] = entryId;
      entryIdsRef.current = ids;
    }

    const path = routePath(next);
    const state = stateWithNavigationId(window.history.state, entryId);
    if (operation === "push") {
      window.history.pushState(state, "", path ?? window.location.href);
    } else {
      window.history.replaceState(state, "", path ?? window.location.href);
    }

    commitNavigation(updated, isNavigationDestination(next.kind) ? "tab" : "forward");
  }, [commitNavigation]);

  const navigateTo = useCallback((
    destination: NavigationDestination,
    replacePhoneHistory = false,
  ) => {
    const current = currentNavigation(navigationRef.current);
    if (current.kind === destination) scrollPageToTop(true);
    const operation = (alreadyCurrent: boolean): "push" | "replace" =>
      replacePhoneHistory && shellMode === "phone"
        ? "replace"
        : alreadyCurrent ? "replace" : "push";
    switch (destination) {
      case "home":
        go({ kind: "home" }, operation(current.kind === "home"));
        break;
      case "browse":
        go({ kind: "browse", page: 1, genre: null, catalogType: null }, operation(current.kind === "browse"));
        break;
      case "history":
        go({ kind: "history" }, operation(current.kind === "history"));
        break;
      case "favorites":
        go({ kind: "favorites" }, operation(current.kind === "favorites"));
        break;
      case "watchlist":
        go({ kind: "watchlist" }, operation(current.kind === "watchlist"));
        break;
      case "downloads":
        go({ kind: "downloads" }, operation(current.kind === "downloads"));
        break;
      case "schedule":
        go({ kind: "schedule" }, operation(current.kind === "schedule"));
        break;
      case "music":
        go({ kind: "music", tab: "listen" }, operation(current.kind === "music"));
        break;
      case "settings":
        go({ kind: "settings" }, operation(current.kind === "settings"));
        break;
    }
  }, [go, shellMode]);

  const selectDrawerDestination = useCallback((destination: NavigationDestination) => {
    closeNavigationMenu(false);
    navigateTo(destination);
  }, [closeNavigationMenu, navigateTo]);

  // The top bar is glass only while page content is under it.
  useEffect(() => {
    const root = document.documentElement;
    const mark = (top: number) => root.toggleAttribute("data-scrolled", top > 4);
    const onScroll = (event: Event) => {
      // Shelves, lists and menus scroll too; only the page itself counts.
      if (event.target === document) mark(document.scrollingElement?.scrollTop ?? 0);
      else if (event.target === mainRef.current) mark(mainRef.current?.scrollTop ?? 0);
    };
    mark(pageScroller()?.scrollTop ?? 0);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [pageKey, shellMode]);

  const previousShellModeRef = useRef(shellMode);
  useEffect(() => {
    if (previousShellModeRef.current === shellMode) return;
    previousShellModeRef.current = shellMode;
    if (navigationMenuOpenRef.current) closeNavigationMenu(false);
    setLibraryMenuOpen(false);
  }, [shellMode, closeNavigationMenu]);

  useEffect(() => {
    if (!phoneNavVisible) setLibraryMenuOpen(false);
  }, [phoneNavVisible]);

  // A page opened from a link has nothing behind it, so Back leads Home.
  const leavePage = () => { if (!back()) go({ kind: "home" }, "replace"); };

  const openAccountRoute = useCallback((kind: "signin" | "signup" | "profiles" | "account", accountId?: string) => {
    setAccountMenuOpen(false);
    go(kind === "signin" && accountId ? { kind: "signin", accountId } : { kind });
  }, [go]);

  const performSignOut = useCallback(() => {
    signOutAccount();
    setAccountMenuOpen(false);
    go({ kind: listLocalAccounts().length > 0 ? "profiles" : "home" });
  }, [go]);

  const back = useCallback((): boolean => {
    if (dismissTopmostBackDismissal()) return true;
    // Cover the brief interval before an effect registers a newly opened layer.
    if (accountMenuOpen) {
      setAccountMenuOpen(false);
      accountMenuToggleRef.current?.focus();
      return true;
    }
    if (libraryMenuOpen) {
      setLibraryMenuOpen(false);
      libraryMenuToggleRef.current?.focus();
      return true;
    }

    if (navigationMenuOpenRef.current) {
      closeNavigationMenu(true);
      return true;
    }

    const current = navigationRef.current;

    if (!canGoBack(current)) {
      const active = currentNavigation(current);
      // A direct Watch deep link has no previous in-app entry. Its explicit
      // Back-to-anime action (and Android Back) should still have a safe parent.
      if (active.kind !== "watch" && active.kind !== "watch-media") return false;

      const animeView: View = {
        kind: "anime",
        url: active.url,
        episodeQuery: "",
        episodePage: 1,
        ...(active.providerId ? { providerId: active.providerId } : {}),
        ...(active.mediaId ? { mediaId: active.mediaId } : {}),
        mediaKind: "anime",
      };
      const updated = replaceNavigation(current, animeView);
      const targetId = entryIdsRef.current[current.index] ?? nextEntryIdRef.current++;
      const ids = entryIdsRef.current.slice();
      ids[current.index] = targetId;
      entryIdsRef.current = ids;

      window.history.replaceState(
        stateWithNavigationId(window.history.state, targetId),
        "",
        routePath(animeView) ?? window.location.href,
      );
      commitNavigation(updated, "back", false);
      exitRequested.current = false;
      return true;
    }

    const updated = backNavigation(current);
    const targetId = entryIdsRef.current[updated.index] ?? 0;
    const target = currentNavigation(updated);
    const path = routePath(target);

    // Android owns its Back stack. Replace the current WebView URL without
    // delegating the system button to WebView history.
    window.history.replaceState(
      stateWithNavigationId(window.history.state, targetId),
      "",
      path ?? window.location.href,
    );

    commitNavigation(updated, "back");
    exitRequested.current = false;
    return true;
  }, [commitNavigation, closeNavigationMenu, libraryMenuOpen, accountMenuOpen]);

  useEffect(() => {
    const current = currentNavigation(navigationRef.current);
    const currentId = entryIdsRef.current[0] ?? 0;
    const path = routePath(current);
    window.history.replaceState(
      stateWithNavigationId(window.history.state, currentId),
      "",
      path ?? window.location.href,
    );
  }, []);

  // Browser/WebView Back and Forward reuse the same app-owned navigation entries.
  useEffect(() => {
    const restoreFromBrowserHistory = (event: PopStateEvent) => {
      const current = navigationRef.current;
      const stateId = readNavigationId(event.state);
      const entryAccountId = readNavigationAccountId(event.state);
      const belongsToAnotherAccount = entryAccountId !== null && entryAccountId !== accountIdRef.current;
      const isUnscopedLegacyEntryAfterSwitch = didSwitchAccountRef.current && entryAccountId === null;
      const targetIndex = stateId === null
        ? -1
        : entryIdsRef.current.lastIndexOf(stateId);

      if (belongsToAnotherAccount || isUnscopedLegacyEntryAfterSwitch) {
        const active = currentNavigation(current);
        const entryId = entryIdsRef.current[current.index] ?? nextEntryIdRef.current++;
        window.history.replaceState(
          stateWithNavigationId(event.state, entryId),
          "",
          routePath(active) ?? "/",
        );
        return;
      }

      if (targetIndex >= 0 && targetIndex < current.entries.length) {
        commitNavigation(
          { entries: current.entries, index: targetIndex },
          targetIndex < current.index ? "back" : "forward",
        );
        return;
      }

      // A browser entry outside the in-memory history but tagged for this profile
      // may have survived an app reload. Adopt its validated URL as before.
      // Entries from older app versions have no profile tag; after switching in
      // this session, the legacy guard above keeps them from crossing profiles.
      // Adopt its validated URL without issuing a content request for bad input.
      const next = viewFromRoute(parseRoute(window.location.href));
      const updated = replaceNavigation(current, next);
      const entryId = entryIdsRef.current[current.index] ?? nextEntryIdRef.current++;
      const ids = entryIdsRef.current.slice();
      ids[current.index] = entryId;
      entryIdsRef.current = ids;
      window.history.replaceState(
        stateWithNavigationId(event.state, entryId),
        "",
        routePath(next) ?? window.location.href,
      );
      commitNavigation(updated, "forward", false);
    };

    window.addEventListener("popstate", restoreFromBrowserHistory);
    return () => window.removeEventListener("popstate", restoreFromBrowserHistory);
  }, [commitNavigation]);

  // Accept custom-scheme links at startup and while the application is open.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const applyIncomingUrl = (value: string, operation: "push" | "replace") => {
      if (!value) return;
      go(viewFromRoute(parseRoute(value)), operation);
    };

    void (async () => {
      try {
        const stopListening = await onOpenUrl((urls) => {
          const incoming = urls[urls.length - 1];
          if (!disposed && incoming) applyIncomingUrl(incoming, "push");
        });
        if (disposed) stopListening();
        else unlisten = stopListening;
      } catch {
        // Browser previews do not provide the native deep-link event source.
      }

      try {
        const startupUrls = await getCurrent();
        const incoming = startupUrls && startupUrls[startupUrls.length - 1];
        if (!disposed && incoming) applyIncomingUrl(incoming, "replace");
      } catch {
        // The app may be running outside a native Tauri shell.
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [go]);

  // Android system Back always uses app-owned history, not WebView history.
  useEffect(() => {
    if (!isTauri() || !/Android/i.test(navigator.userAgent)) return;

    let disposed = false;
    let listener: Awaited<ReturnType<typeof onBackButtonPress>> | null = null;

    const register = async () => {
      try {
        const registered = await onBackButtonPress(() => {
          if (closePhoneKeyboard()) return;
          if (back()) return;
          if (exitRequested.current) return;
          // Music plays on, as in other music apps; closing the app ends it.
          if (window.Anime3rbAndroid?.leaveWithMusic?.()) return;

          exitRequested.current = true;
          void exit(0).catch((error: unknown) => {
            exitRequested.current = false;
            console.error("Unable to exit after root Android Back.", error);
          });
        });

        if (disposed) {
          void registered.unregister().catch((error: unknown) => {
            console.error("Unable to unregister the Android Back listener.", error);
          });
          return;
        }
        listener = registered;
      } catch (error) {
        console.error("Unable to register the Android Back listener.", error);
      }
    };

    void register();

    return () => {
      disposed = true;
      if (listener) {
        void listener.unregister().catch((error: unknown) => {
          console.error("Unable to unregister the Android Back listener.", error);
        });
      }
    };
  }, [back]);

  const updateSearchInput = (value: string) => {
    setQuery(value);
    const current = currentNavigation(navigationRef.current);
    if (current.kind === "search") {
      go({ ...current, draft: value }, "replace");
    }
  };

  // Home rails mix episodes and titles: episode cards can open Watch directly.
  const openCard = (url: string) => {
    const identity = mediaIdentityFromUrl(url);
    if (url.includes("/episode/")) {
      go({
        kind: "watch",
        url: animeUrlFor(url),
        number: episodeNumber(url),
        providerId: identity.providerId,
        mediaId: identity.mediaId,
      });
    } else {
      go({
        kind: "anime",
        url,
        episodeQuery: "",
        episodePage: 1,
        providerId: identity.providerId,
        mediaId: identity.mediaId,
        mediaKind: "anime",
      });
    }
  };

  const runSearch = (value: string, provider?: string) => {
    const current = currentNavigation(navigationRef.current);
    const text = cleanSearchText(value);
    if (!text) return;

    setQuery(text);
    go(
      { kind: "search", query: text, draft: text, ...(provider ? { provider } : {}) },
      current.kind === "search" ? "replace" : "push",
    );
  };

  // macOS keeps its own traffic lights over the top bar (tauri.macos.conf.json).
  const nativeWindowControls = IS_MACOS && isTauri();
  const searchInputValue = view.kind === "search" ? view.draft : query;
  const musicPlayer = useMusicPlayer();
  const musicLoaded = musicPlayer.index >= 0;
  // Music stops for a video, and Now Playing closes when a page opens under it.
  useEffect(() => {
    const watching = isWatchKind(view.kind);
    if (watching) {
      pauseMusic({ ring: false });
      setMusicExpanded(false);
    }
    // YouTube's paused player card would sit over the video.
    setYouTubeHidden(watching);
  }, [view.kind]);
  const openMusic = useCallback((
    tab: "listen" | "search" | "library",
    query?: string,
    source?: MusicRouteSource | "all",
    replace?: boolean,
  ) => {
    go({
      kind: "music",
      tab,
      ...(tab === "search" && query ? { query } : {}),
      ...(tab === "search" && source && source !== "all" ? { source } : {}),
    }, replace ? "replace" : "push");
  }, [go]);

  const musicOnResults = view.kind === "music" && view.tab === "search";
  const searchMusic = useCallback(
    // A new search from the results page replaces it; from elsewhere it opens one.
    (text: string, source: MusicRouteSource | "all") => openMusic("search", text, source, musicOnResults),
    [openMusic, musicOnResults],
  );

  const searchVisible = showsSearch(view.kind, shellMode === "phone");

  return (
    <>
      <div
        className="app"
        data-shell={shellMode}
        data-tauri-desktop={IS_DESKTOP ? "true" : "false"}
        data-tauri-windows={
          IS_DESKTOP && isTauri() && /Windows/i.test(navigator.userAgent) ? "true" : "false"
        }
        data-maximized={windowMaximized ? "true" : undefined}
        data-phone-nav={phoneNavVisible ? "true" : "false"}
        data-phone-place={phonePlace ?? undefined}
        data-topbar={!topbarVisible ? "none" : gate ? "buttons" : undefined}
        data-platform={IS_IOS ? "ios" : nativeWindowControls ? "macos" : undefined}
        data-music={musicLoaded && !isWatchKind(view.kind) ? "on" : undefined}
      >
        <a className="skip-link" href="#main-content">Skip to main content</a>
        {IS_DESKTOP && !nativeWindowControls && (
          <div className="window-chrome">
            <WindowControls />
          </div>
        )}
        <div className="app-shell">
          {(shellMode === "desktop" || shellMode === "rail") && (
            <aside className="app-sidebar" data-tauri-drag-region="deep">
              <nav className="sidebar-groups" aria-label="App pages">
                {NAVIGATION_GROUPS.map((group) => (
                  <div className="sidebar-group" key={group.label}>
                    <p className="sidebar-group-label">{group.label}</p>
                    <div className="sidebar-links">
                      {group.items.map((item) => (
                        <button
                          key={item.destination}
                          type="button"
                          className={`sidebar-link${view.kind === item.destination ? " is-active" : ""}`}
                          aria-current={view.kind === item.destination ? "page" : undefined}
                          title={item.label}
                          onClick={() => navigateTo(item.destination)}
                        >
                          <Icon name={item.icon} size={20} />
                          <span className="sidebar-link-label">{item.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </nav>
            </aside>
          )}

          <div className="app-main">
            {/* "deep": the whole bar moves the window, except its buttons and fields. */}
            {topbarVisible && <header className="topbar" data-tauri-drag-region="deep">
              <div className="topbar-start">
                {IS_DESKTOP && !nativeWindowControls && <WindowControls />}
                {phonePlace === "page" ? (
                  <button className="topbar-back" type="button" aria-label="Back" onClick={leavePage}>
                    <Icon name="chevron-left" size={22} />
                  </button>
                ) : phonePlace !== "task" && !gate && (
                  <button className="brand" type="button" aria-label="Kurogane home" onClick={() => go({ kind: "home" })}>
                    <img className="brand-logo" src={appLogo} alt="" aria-hidden="true" />
                    <span className="brand-name">Kuro<b>gane</b></span>
                  </button>
                )}
              </div>
              {view.kind === "music" ? (
                <MusicSearchBox
                  query={view.tab === "search" ? view.query ?? "" : ""}
                  source={view.tab === "search" ? view.source ?? "all" : "all"}
                  onSearch={searchMusic}
                />
              ) : searchVisible && (
                <SearchBox
                  value={searchInputValue}
                  provider={view.kind === "search" ? view.provider : undefined}
                  onChange={updateSearchInput}
                  onSearch={runSearch}
                  onOpenTitle={openCard}
                />
              )}
              {(phonePlace === null || phonePlace === "tab") && !gate && <div className="topbar-actions">
                <button ref={accountMenuToggleRef} className="account-menu-toggle" type="button"
                  aria-label="Account menu" aria-haspopup="menu" aria-expanded={accountMenuOpen}
                  aria-controls="account-menu" onClick={() => setAccountMenuOpen((open) => !open)}>
                  {currentAccount
                    ? <ProfileAvatarImage avatar={currentAccount.avatar} still initials={accountInitials(currentAccount.displayName, currentAccount.email)} />
                    : <Icon name="person" size={18} />}
                </button>
                {accountMenuOpen && (
                  <div ref={exits.fade} className="account-menu-scrim" aria-hidden="true" data-tauri-drag-region="false" />
                )}
                {accountMenuOpen && (
                  <div id="account-menu" className="account-menu-popover" role="menu" aria-label="Account menu" ref={attachAccountMenu} data-tauri-drag-region="false">
                    <div className="account-menu-current">
                      <span className="account-menu-avatar" aria-hidden="true">
                        {currentAccount
                          ? <ProfileAvatarImage avatar={currentAccount.avatar} still initials={accountInitials(currentAccount.displayName, currentAccount.email)} />
                          : <Icon name="person" size={18} />}
                      </span>
                      <span className="account-menu-identity">
                        <strong>{accountStatus.corrupt ? "Account data error" : currentAccount?.displayName ?? "Guest"}</strong>
                        <small>{accountStatus.corrupt ? "Export or repair account data" : currentAccount ? profileDetail(currentAccount) : "Guest profile"}</small>
                      </span>
                    </div>
                    <hr className="account-menu-separator" />
                    <button type="button" role="menuitem" onClick={() => openAccountRoute("profiles")}>
                      <Icon name="people" size={16} /><span>Switch profile</span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => openAccountRoute("signup")}>
                      <Icon name="person-add" size={16} /><span>Create account</span>
                    </button>
                    <hr className="account-menu-separator" />
                    <button type="button" role="menuitem" onClick={() => openAccountRoute("account")}>
                      <Icon name="person" size={16} /><span>Account settings</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        navigateTo("settings");
                      }}
                    >
                      <Icon name="settings" size={16} /><span>Settings</span>
                    </button>
                    <hr className="account-menu-separator" />
                    {currentAccount?.kind === "account"
                      ? <button type="button" role="menuitem" onClick={performSignOut}><Icon name="sign-out" size={16} /><span>Sign out</span></button>
                      : <button type="button" role="menuitem" onClick={() => openAccountRoute("signin")}><span className="account-menu-sign-in-icon"><Icon name="sign-out" size={16} /></span><span>Sign in</span></button>}
                  </div>
                )}
                {/* Only where neither the sidebar nor the tab bar is there. */}
                {shellMode === "tablet" && <button ref={navigationMenuToggleRef} className="navigation-menu-toggle" type="button"
                  aria-label={navigationMenuOpen ? "Close navigation" : "Open navigation"}
                  aria-expanded={navigationMenuOpen} aria-controls="app-navigation"
                  onClick={() => navigationMenuOpen ? closeNavigationMenu(true) : openNavigationMenu()}>
                  <Icon name={navigationMenuOpen ? "close" : "menu"} size={21} />
                </button>}
              </div>}
            </header>}

            {(navigationMenuOpen || navigationMenuLeaving) && (
              <div
                className={`navigation-menu-layer${navigationMenuOpen ? "" : " is-closing"}`}
                aria-hidden={navigationMenuOpen ? undefined : true}
                inert={!navigationMenuOpen}
              >
                <button
                  className="navigation-menu-backdrop"
                  type="button"
                  aria-label="Close navigation"
                  tabIndex={-1}
                  onClick={() => closeNavigationMenu(true)}
                />
                <aside
                  id="app-navigation"
                  className="navigation-menu-drawer"
                  ref={navigationMenuDialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="App navigation"
                  tabIndex={-1}
                >
                  <div className="navigation-menu-header">
                    <span>Menu</span>
                    <button
                      className="navigation-menu-close"
                      type="button"
                      aria-label="Close navigation"
                      onClick={() => closeNavigationMenu(true)}
                    >
                      <Icon name="close" size={20} />
                    </button>
                  </div>
                  <nav className="navigation-menu-links" aria-label="App pages">
                    {NAVIGATION_GROUPS.map((group) => (
                      <div className="navigation-menu-group" key={group.label}>
                        <p className="navigation-menu-group-label">{group.label}</p>
                        {group.items.map((item) => (
                          <button
                            key={item.destination}
                            className={`navigation-menu-link${view.kind === item.destination ? " is-active" : ""}`}
                            aria-current={view.kind === item.destination ? "page" : undefined}
                            type="button"
                            onClick={() => selectDrawerDestination(item.destination)}
                          >
                            <Icon name={item.icon} size={20} /><span>{item.label}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </nav>
                </aside>
              </div>
            )}

      <main id="main-content" ref={mainRef} tabIndex={-1} key={accountStatus.corrupt ? "corrupt" : currentAccount?.id ?? "guest"} data-account-revision={accountRevision}>
        <Suspense key={pageRevision} fallback={<div className="screen-loading" aria-busy="true" />}>
        {view.kind === "provider-not-found" && (
          <EmptyState error level={1} icon="warning" title="Provider unavailable" actions={<Button variant="primary" onClick={() => go({ kind: "home" })}>Go home</Button>}>
            This link uses the provider "{view.providerId}", which is not registered in this version of Kurogane.
          </EmptyState>
        )}
        {view.kind === "not-found" && (
          <EmptyState error level={1} icon="search" title="Page not found" actions={<Button variant="primary" onClick={() => go({ kind: "home" })}>Go home</Button>}>
            This URL is invalid or is not supported by Kurogane.
          </EmptyState>
        )}
        {view.kind === "home" && (
          <HomeScreen
            open={openCard}
            browseTo={(selection) => go({
              kind: "browse",
              page: 1,
              genre: selection.genre,
              catalogType: selection.catalogType,
              sort: selection.sort ?? null,
            })}
            resume={(url, play) => {
              const identity = mediaIdentityFromUrl(url);
              go({
                kind: "watch",
                url,
                number: play,
                providerId: identity.providerId,
                mediaId: identity.mediaId,
              });
            }}
          />
        )}
        {view.kind === "history" && (
          <HistoryScreen
            onOpenTitle={openCard}
            onOpenEpisode={(url, number) => {
              const identity = mediaIdentityFromUrl(url);
              go({
                kind: "watch",
                url,
                number,
                providerId: identity.providerId,
                mediaId: identity.mediaId,
              });
            }}
            onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })}
          />
        )}
        {view.kind === "favorites" && (
          <FavoritesScreen open={openCard} onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })} />
        )}
        {view.kind === "watchlist" && (
          <WatchlistScreen
            open={openCard}
            onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })}
          />
        )}
        {view.kind === "downloads" && (
          <DownloadsScreen
            onOpenMusic={() => openMusic("listen")}
            onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })}
            onOpenEpisode={({ anime, episode }) => {
              const { providerId, mediaId } = mediaIdentityFromUrl(anime.url);
              if (anime.kind === "movie" && anime.id) {
                go({ kind: "watch-media", url: anime.url, mediaId: anime.id, providerId });
                return;
              }
              go({
                kind: "watch",
                url: anime.url,
                number: episode.number,
                providerId,
                mediaId,
                ...(episode.seasonNumber != null ? { seasonNumber: episode.seasonNumber } : {}),
              });
            }}
          />
        )}
        {view.kind === "music" && (
          <MusicScreen
            tab={view.tab}
            query={view.query ?? ""}
            source={view.source ?? "all"}
            onNavigate={openMusic}
          />
        )}
        {view.kind === "schedule" && (
          <ScheduleScreen onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })} />
        )}
        {view.kind === "settings" && (
          <SettingsScreen
            themePreference={themePreference}
            resolvedTheme={resolvedTheme}
            onThemePreferenceChange={setThemePreference}
            onOpenAccount={() => go({ kind: "account" })}
          />
        )}
        {(view.kind === "signin" || view.kind === "signup" || view.kind === "profiles" || view.kind === "account") && (
          <AccountScreen
            page={view.kind}
            accountId={view.kind === "signin" ? view.accountId : undefined}
            onNavigate={(page, accountId) => {
              const accountGate = view.kind === "profiles" || view.kind === "signin" || view.kind === "signup";
              const operation = accountGate ? "replace" : undefined;
              if (page === "home") go({ kind: "home" }, operation);
              else if (page === "signin" && accountId) go({ kind: "signin", accountId }, operation);
              else go({ kind: page }, operation);
            }}
          />
        )}
        {view.kind === "search" && <SearchScreen query={view.query} provider={view.provider} open={openCard} />}
        {view.kind === "browse" && (
          <BrowseScreen
            page={view.page}
            genre={view.genre}
            catalogType={view.catalogType}
            sort={view.sort ?? null}
            ascending={view.ascending}
            open={openCard}
            onPage={(page) => go({ ...view, page }, "replace")}
            onFilters={(filters) => {
              go({ ...view, page: 1, sort: null, ascending: undefined, ...filters }, "replace");
            }}
            onSortChange={(sort, ascending) => go({ ...view, page: 1, sort, ascending }, "replace")}
          />
        )}
        {view.kind === "anime" && (
          <AnimeScreen
            url={view.url}
            // Phones have Back in the top bar, where it stays while scrolling.
            onBack={phonePlace ? undefined : leavePage}
            episodeQuery={view.episodeQuery}
            episodePage={view.episodePage}
            seasonNumber={view.seasonNumber}
            onSeasonChange={(seasonNumber) => {
              const current = currentNavigation(navigationRef.current);
              if (current.kind === "anime") go({ ...current, seasonNumber, episodePage: 1 }, "replace");
            }}
            onEpisodeQueryChange={(episodeQuery) => {
              const current = currentNavigation(navigationRef.current);
              if (current.kind === "anime") go({ ...current, episodeQuery, episodePage: 1 }, "replace");
            }}
            onEpisodePageChange={(episodePage) => {
              const current = currentNavigation(navigationRef.current);
              if (current.kind === "anime") go({ ...current, episodePage }, "replace");
            }}
            onSelectEpisode={(number, seasonNumber) => go({
              kind: "watch",
              url: view.url,
              number,
              ...(view.providerId ? { providerId: view.providerId } : {}),
              ...(view.mediaId ? { mediaId: view.mediaId } : {}),
              ...(seasonNumber !== undefined ? { seasonNumber } : {}),
            })}
            onSelectMovie={(mediaId) => go({
              kind: "watch-media",
              url: view.url,
              mediaId,
              ...(view.providerId ? { providerId: view.providerId } : {}),
            })}
            onSelectRelatedAnime={(relatedUrl) => {
              const identity = mediaIdentityFromUrl(relatedUrl);
              go({
                kind: "anime",
                url: relatedUrl,
                episodeQuery: "",
                episodePage: 1,
                providerId: identity.providerId,
                mediaId: identity.mediaId,
                mediaKind: "anime",
              });
            }}
          />
        )}
        {view.kind === "watch" && (
          <WatchScreen
            url={view.url}
            episodeNumber={view.number}
            seasonNumber={view.seasonNumber}
            onSelectEpisode={(number, seasonNumber) => go({
              kind: "watch",
              url: view.url,
              number,
              ...(view.providerId ? { providerId: view.providerId } : {}),
              ...(view.mediaId ? { mediaId: view.mediaId } : {}),
              ...(seasonNumber !== undefined ? { seasonNumber } : {}),
            }, "replace")}
            onBack={back}
          />
        )}
        {view.kind === "watch-media" && (
          <WatchScreen
            url={view.url}
            mediaId={view.mediaId}
            onBack={back}
          />
        )}
        </Suspense>
            </main>
            {!isWatchKind(view.kind) && <MiniPlayer />}
            <NowPlaying />
            <UpdateBanner paused={isWatchKind(view.kind)} />
            <StorageFullNotice />
            <SleepOverlay />
          </div>
        </div>

        {phoneNavVisible && (
          <>
            {libraryMenuOpen && (
              <div id="library-menu" className="library-menu" role="menu" aria-label="Library" ref={attachLibraryMenu}>
                <p className="library-menu-label" aria-hidden="true">Library</p>
                {LIBRARY_DESTINATIONS.map((item) => (
                  <button
                    key={item.destination}
                    type="button"
                    role="menuitem"
                    className={view.kind === item.destination ? "is-active" : undefined}
                    aria-current={view.kind === item.destination ? "page" : undefined}
                    onClick={() => {
                      setLibraryMenuOpen(false);
                      navigateTo(item.destination);
                    }}
                  >
                    <Icon name={item.icon} size={20} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}
            <nav className="bottom-nav" aria-label="Primary">
              {PHONE_NAV_ITEMS.map((item) => (
                <button
                  key={item.destination}
                  type="button"
                  className={`bottom-nav-item${view.kind === item.destination ? " is-active" : ""}`}
                  aria-current={view.kind === item.destination ? "page" : undefined}
                  onClick={() => {
                    setLibraryMenuOpen(false);
                    navigateTo(item.destination, true);
                  }}
                >
                  <Icon name={item.icon} size={22} />
                  <span>{item.label}</span>
                </button>
              ))}
              <button
                ref={libraryMenuToggleRef}
                type="button"
                className={`bottom-nav-item${isLibraryDestination(view.kind) ? " is-active" : ""}`}
                aria-current={isLibraryDestination(view.kind) ? "page" : undefined}
                aria-haspopup="menu"
                aria-expanded={libraryMenuOpen}
                aria-controls="library-menu"
                onClick={() => setLibraryMenuOpen((open) => !open)}
              >
                <Icon name="bookmark" size={22} />
                <span>Library</span>
              </button>
            </nav>
          </>
        )}
      </div>
    </>
  );
}
