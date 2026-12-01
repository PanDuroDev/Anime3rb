import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import UpdateBanner from "./components/UpdateBanner";
import { Icon } from "./components/Icon";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "./lib/episode-url";
import {
  backNavigation,
  canGoBack,
  createNavigationHistory,
  currentNavigation,
  pushNavigation,
  replaceNavigation,
  type NavigationHistory,
} from "./lib/navigation-history";
import { parseRoute, serializeRoute, type AppRoute } from "./lib/routes";
import HomeScreen from "./screens/HomeScreen";
import SearchScreen from "./screens/SearchScreen";
import BrowseScreen from "./screens/BrowseScreen";
import AnimeScreen from "./screens/AnimeScreen";
import WatchScreen from "./screens/WatchScreen";
import HistoryScreen from "./screens/HistoryScreen";
import WatchlistScreen from "./screens/WatchlistScreen";
import SettingsScreen from "./screens/SettingsScreen";
import FavoritesScreen from "./screens/FavoritesScreen";
import { useThemePreference } from "./lib/use-theme-preference";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string; draft: string }
  | { kind: "browse"; page: number; genre: string | null; catalogType: string | null }
  | { kind: "anime"; url: string; episodeQuery: string; episodePage: number }
  | { kind: "watch"; url: string; number: number }
  | { kind: "history" }
  | { kind: "watchlist" }
  | { kind: "favorites" }
  | { kind: "settings" }
  | { kind: "not-found"; path: string };

const ROUTE_HISTORY_STATE_KEY = "__anime3rbNavigationId";

function viewFromRoute(route: AppRoute): View {
  switch (route.kind) {
    case "home":
      return { kind: "home" };
    case "search":
      return { kind: "search", query: route.query, draft: route.query };
    case "browse":
      return {
        kind: "browse",
        page: route.page,
        genre: route.genre ?? null,
        catalogType: route.catalogType ?? null,
      };
    case "history":
      return { kind: "history" };
    case "watchlist":
      return { kind: "watchlist" };
    case "favorites":
      return { kind: "favorites" };
    case "settings":
      return { kind: "settings" };
    case "anime":
      return { kind: "anime", url: route.url, episodeQuery: "", episodePage: 1 };
    case "watch":
      return { kind: "watch", url: route.url, number: route.number };
    case "not-found":
      return route;
  }
}

function routeFromView(view: View): AppRoute {
  switch (view.kind) {
    case "home":
      return { kind: "home" };
    case "search":
      return { kind: "search", query: view.query };
    case "browse":
      return {
        kind: "browse",
        page: view.page,
        ...(view.genre ? { genre: view.genre } : {}),
        ...(view.catalogType ? { catalogType: view.catalogType } : {}),
      };
    case "history":
      return { kind: "history" };
    case "watchlist":
      return { kind: "watchlist" };
    case "favorites":
      return { kind: "favorites" };
    case "settings":
      return { kind: "settings" };
    case "anime":
      return { kind: "anime", url: view.url };
    case "watch":
      return { kind: "watch", url: view.url, number: view.number };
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

function stateWithNavigationId(state: unknown, id: number): Record<string, unknown> {
  const existing =
    typeof state === "object" && state !== null && !Array.isArray(state)
      ? (state as Record<string, unknown>)
      : {};
  return { ...existing, [ROUTE_HISTORY_STATE_KEY]: id };
}

export default function App() {
  const { themePreference, resolvedTheme, setThemePreference } = useThemePreference();
  const initialNavigationId = readNavigationId(window.history.state) ?? 0;
  const [navigation, setNavigation] = useState<NavigationHistory<View>>(() =>
    createNavigationHistory<View>(viewFromRoute(parseRoute(window.location.href))),
  );
  const navigationRef = useRef(navigation);
  const entryIdsRef = useRef<number[]>([initialNavigationId]);
  const nextEntryIdRef = useRef(initialNavigationId + 1);
  const exitRequested = useRef(false);
  const [query, setQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuOpenRef = useRef(false);
  const mobileMenuToggleRef = useRef<HTMLButtonElement>(null);
  const mobileMenuDialogRef = useRef<HTMLElement>(null);
  const restoreMobileMenuFocusRef = useRef(true);
  const view = currentNavigation(navigation);
  const mainRef = useRef<HTMLElement>(null);
  const activeViewKey = view.kind === "watchlist"
    ? "watchlist"
    : view.kind === "favorites"
      ? "favorites"
      : view.kind === "watch"
    ? `watch:${view.url}:${view.number}`
    : view.kind === "anime"
      ? `anime:${view.url}`
      : view.kind === "search"
        ? `search:${view.query}`
        : view.kind === "browse"
          ? "browse:" + view.page + ":" + (view.genre ?? "") + ":" + (view.catalogType ?? "")
          : view.kind === "history"
            ? "history"
            : view.kind === "settings"
              ? "settings"
              : view.kind === "not-found"
                ? `not-found:${view.path}`
                : "home";
  const previousViewKey = useRef(activeViewKey);

  useEffect(() => {
    if (previousViewKey.current === activeViewKey) return;
    previousViewKey.current = activeViewKey;
    mainRef.current?.focus({ preventScroll: true });
  }, [activeViewKey]);

  const closeMobileMenu = useCallback((restoreFocus = true) => {
    restoreMobileMenuFocusRef.current = restoreFocus;
    mobileMenuOpenRef.current = false;
    setMobileMenuOpen(false);
  }, []);

  const openMobileMenu = useCallback(() => {
    restoreMobileMenuFocusRef.current = true;
    mobileMenuOpenRef.current = true;
    setMobileMenuOpen(true);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    mobileMenuDialogRef.current
      ?.querySelector<HTMLElement>(".mobile-navigation-link")
      ?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileMenu(true);
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = mobileMenuDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      if (restoreMobileMenuFocusRef.current) {
        mobileMenuToggleRef.current?.focus();
      }
      restoreMobileMenuFocusRef.current = true;
    };
  }, [mobileMenuOpen, closeMobileMenu]);

  const commitNavigation = useCallback((next: NavigationHistory<View>) => {
    if (next === navigationRef.current) return;
    if (mobileMenuOpenRef.current) closeMobileMenu(false);
    navigationRef.current = next;
    setNavigation(next);
  }, [closeMobileMenu]);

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

    commitNavigation(updated);
    if (operation === "push") window.scrollTo({ top: 0 });
  }, [commitNavigation]);

  const back = useCallback((): boolean => {
    if (mobileMenuOpenRef.current) {
      closeMobileMenu(true);
      return true;
    }

    const current = navigationRef.current;

    if (!canGoBack(current)) {
      const active = currentNavigation(current);
      // A direct Watch deep link has no previous in-app entry. Its explicit
      // Back-to-anime action (and Android Back) should still have a safe parent.
      if (active.kind !== "watch") return false;

      const animeView: View = {
        kind: "anime",
        url: active.url,
        episodeQuery: "",
        episodePage: 1,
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
      commitNavigation(updated);
      exitRequested.current = false;
      window.scrollTo({ top: 0 });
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

    commitNavigation(updated);
    exitRequested.current = false;
    window.scrollTo({ top: 0 });
    return true;
  }, [commitNavigation, closeMobileMenu]);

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
      const targetIndex = stateId === null
        ? -1
        : entryIdsRef.current.lastIndexOf(stateId);

      if (targetIndex >= 0 && targetIndex < current.entries.length) {
        commitNavigation({ entries: current.entries, index: targetIndex });
        window.scrollTo({ top: 0 });
        return;
      }

      // A browser entry created outside this app has no app-owned history ID.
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
      commitNavigation(updated);
      window.scrollTo({ top: 0 });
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
          if (back()) return;
          if (exitRequested.current) return;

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
    if (url.includes("/episode/")) {
      go({ kind: "watch", url: animeUrlFor(url), number: episodeNumber(url) });
    } else {
      go({ kind: "anime", url, episodeQuery: "", episodePage: 1 });
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const current = currentNavigation(navigationRef.current);
    const text = (current.kind === "search" ? current.draft : query).trim();
    if (!text) return;

    setQuery(text);
    go(
      { kind: "search", query: text, draft: text },
      current.kind === "search" ? "replace" : "push",
    );
  };

  const searchInputValue = view.kind === "search" ? view.draft : query;
  const showGlobalSearch =
    view.kind === "home" || view.kind === "search" || view.kind === "browse";

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className={`topbar${view.kind === "watch" ? " is-watch" : ""}`}>
        <button className="brand" type="button" onClick={() => go({ kind: "home" })}>
          <span className="brand-dot"><Icon name="play" size={15} /></span> Anime<b>3rb</b>
        </button>
        <button
          ref={mobileMenuToggleRef}
          className="mobile-menu-toggle"
          type="button"
          aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-navigation"
          onClick={() => mobileMenuOpen ? closeMobileMenu(true) : openMobileMenu()}
        >
          <Icon name={mobileMenuOpen ? "close" : "menu"} size={21} />
        </button>
        {showGlobalSearch && (
          <form className="searchbox" role="search" aria-label="Anime search" onSubmit={submit}>
            <input
              value={searchInputValue}
              onChange={(event) => updateSearchInput(event.target.value)}
              placeholder="Search anime…"
              aria-label="Search"
            />
            <button type="submit" aria-label="Submit search">
              <Icon name="arrowRight" size={18} />
            </button>
          </form>
        )}
        <nav className="topnav" aria-label="Main navigation">
          <button
            className={`nav-link${view.kind === "home" ? " is-active" : ""}`}
            aria-current={view.kind === "home" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "home" })}
          >
            Home
          </button>
          <button
            className={`nav-link${view.kind === "browse" ? " is-active" : ""}`}
            aria-current={view.kind === "browse" ? "page" : undefined}
            type="button"
            onClick={() => go(
              { kind: "browse", page: 1, genre: null, catalogType: null },
              view.kind === "browse" ? "replace" : "push",
            )}
          >
            Browse
          </button>
          <button
            className={`nav-link${view.kind === "history" ? " is-active" : ""}`}
            aria-current={view.kind === "history" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "history" }, view.kind === "history" ? "replace" : "push")}
          >
            History
          </button>
          <button
            className={`nav-link${view.kind === "favorites" ? " is-active" : ""}`}
            aria-current={view.kind === "favorites" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "favorites" }, view.kind === "favorites" ? "replace" : "push")}
          >
            Favorites
          </button>
          <button
            className={`nav-link${view.kind === "watchlist" ? " is-active" : ""}`}
            aria-current={view.kind === "watchlist" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "watchlist" })}
          >
            Watchlist
          </button>
          <button
            className={`nav-link${view.kind === "settings" ? " is-active" : ""}`}
            aria-current={view.kind === "settings" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "settings" }, view.kind === "settings" ? "replace" : "push")}
          >
            Settings
          </button>
        </nav>
      </header>

      {mobileMenuOpen && (
        <div className="mobile-navigation-layer">
          <button
            className="mobile-navigation-backdrop"
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            onClick={() => closeMobileMenu(true)}
          />
          <aside
            id="mobile-navigation"
            className="mobile-navigation-drawer"
            ref={mobileMenuDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            tabIndex={-1}
          >
            <div className="mobile-navigation-header">
              <span>Menu</span>
              <button
                className="mobile-navigation-close"
                type="button"
                aria-label="Close navigation"
                onClick={() => closeMobileMenu(true)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <nav className="mobile-navigation-links" aria-label="Mobile pages">
              <button
                className={`mobile-navigation-link${view.kind === "home" ? " is-active" : ""}`}
                aria-current={view.kind === "home" ? "page" : undefined}
                type="button"
                onClick={() => { closeMobileMenu(false); go({ kind: "home" }); }}
              >
                <Icon name="home" size={20} /><span>Home</span>
              </button>
              <button
                className={`mobile-navigation-link${view.kind === "browse" ? " is-active" : ""}`}
                aria-current={view.kind === "browse" ? "page" : undefined}
                type="button"
                onClick={() => {
                  closeMobileMenu(false);
                  go(
                    { kind: "browse", page: 1, genre: null, catalogType: null },
                    view.kind === "browse" ? "replace" : "push",
                  );
                }}
              >
                <Icon name="compass" size={20} /><span>Browse</span>
              </button>
              <button
                className={`mobile-navigation-link${view.kind === "history" ? " is-active" : ""}`}
                aria-current={view.kind === "history" ? "page" : undefined}
                type="button"
                onClick={() => { closeMobileMenu(false); go({ kind: "history" }, view.kind === "history" ? "replace" : "push"); }}
              >
                <Icon name="history" size={20} /><span>History</span>
              </button>
              <button
                className={`mobile-navigation-link${view.kind === "favorites" ? " is-active" : ""}`}
                aria-current={view.kind === "favorites" ? "page" : undefined}
                type="button"
                onClick={() => { closeMobileMenu(false); go({ kind: "favorites" }, view.kind === "favorites" ? "replace" : "push"); }}
              >
                <Icon name="heart" size={20} /><span>Favorites</span>
              </button>
              <button
                className={`mobile-navigation-link${view.kind === "watchlist" ? " is-active" : ""}`}
                aria-current={view.kind === "watchlist" ? "page" : undefined}
                type="button"
                onClick={() => { closeMobileMenu(false); go({ kind: "watchlist" }); }}
              >
                <Icon name="bookmark" size={20} /><span>Watchlist</span>
              </button>
              <button
                className={`mobile-navigation-link${view.kind === "settings" ? " is-active" : ""}`}
                aria-current={view.kind === "settings" ? "page" : undefined}
                type="button"
                onClick={() => { closeMobileMenu(false); go({ kind: "settings" }, view.kind === "settings" ? "replace" : "push"); }}
              >
                <Icon name="settings" size={20} /><span>Settings</span>
              </button>
            </nav>
          </aside>
        </div>
      )}

      <main id="main-content" ref={mainRef} tabIndex={-1}>
        {view.kind === "not-found" && (
          <section className="empty-state state-error" role="alert">
            <h1>Page not found</h1>
            <p>This URL is invalid or is not supported by Anime3rb.</p>
            <button className="primary" type="button" onClick={() => go({ kind: "home" })}>
              Go home
            </button>
          </section>
        )}
        {view.kind === "home" && (
          <HomeScreen
            open={openCard}
            resume={(url, play) => go({ kind: "watch", url, number: play })}
          />
        )}
        {view.kind === "history" && (
          <HistoryScreen
            onOpenEpisode={(url, number) => go({ kind: "watch", url, number })}
          />
        )}
        {view.kind === "favorites" && <FavoritesScreen open={openCard} />}
        {view.kind === "watchlist" && (
          <WatchlistScreen
            open={openCard}
            onBrowse={() => go({ kind: "browse", page: 1, genre: null, catalogType: null })}
          />
        )}
        {view.kind === "settings" && (
          <SettingsScreen
            themePreference={themePreference}
            resolvedTheme={resolvedTheme}
            onThemePreferenceChange={setThemePreference}
          />
        )}
        {view.kind === "search" && <SearchScreen query={view.query} open={openCard} />}
        {view.kind === "browse" && (
          <BrowseScreen
            page={view.page}
            genre={view.genre}
            catalogType={view.catalogType}
            open={openCard}
            onPage={(page) => go({ ...view, page }, "replace")}
            onFilters={(filters) => go({ ...view, page: 1, ...filters }, "replace")}
          />
        )}
        {view.kind === "anime" && (
          <AnimeScreen
            url={view.url}
            episodeQuery={view.episodeQuery}
            episodePage={view.episodePage}
            onEpisodeQueryChange={(episodeQuery) => go(
              { ...view, episodeQuery, episodePage: 1 },
              "replace",
            )}
            onEpisodePageChange={(episodePage) => go(
              { ...view, episodePage },
              "replace",
            )}
            onSelectEpisode={(number) => go({ kind: "watch", url: view.url, number })}
          />
        )}
        {view.kind === "watch" && (
          <WatchScreen
            url={view.url}
            episodeNumber={view.number}
            onSelectEpisode={(number) => go({ kind: "watch", url: view.url, number }, "replace")}
            onBack={back}
          />
        )}
      </main>
      <UpdateBanner />
    </div>
  );
}
