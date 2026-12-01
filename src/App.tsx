import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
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
import HomeScreen from "./screens/HomeScreen";
import SearchScreen from "./screens/SearchScreen";
import BrowseScreen from "./screens/BrowseScreen";
import AnimeScreen from "./screens/AnimeScreen";
import WatchScreen from "./screens/WatchScreen";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string; draft: string }
  | { kind: "browse"; page: number }
  | { kind: "anime"; url: string; episodeQuery: string; episodePage: number }
  | { kind: "watch"; url: string; number: number };

export default function App() {
  const [navigation, setNavigation] = useState<NavigationHistory<View>>(() =>
    createNavigationHistory<View>({ kind: "home" }),
  );
  const navigationRef = useRef(navigation);
  const exitRequested = useRef(false);
  const [query, setQuery] = useState("");
  const view = currentNavigation(navigation);

  const commitNavigation = useCallback((next: NavigationHistory<View>) => {
    if (next === navigationRef.current) return;
    navigationRef.current = next;
    setNavigation(next);
  }, []);

  const go = useCallback((
    next: View,
    operation: "push" | "replace" = "push",
  ) => {
    const current = navigationRef.current;
    const updated = operation === "replace"
      ? replaceNavigation(current, next)
      : pushNavigation(current, next);
    if (updated === current) return;

    commitNavigation(updated);
    if (operation === "push") window.scrollTo({ top: 0 });
  }, [commitNavigation]);

  const back = useCallback((): boolean => {
    const current = navigationRef.current;
    if (!canGoBack(current)) return false;

    commitNavigation(backNavigation(current));
    exitRequested.current = false;
    window.scrollTo({ top: 0 });
    return true;
  }, [commitNavigation]);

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

  return (
    <div className="app">
      <header className={`topbar${view.kind === "watch" ? " is-watch" : ""}`}>
        <button className="brand" type="button" onClick={() => go({ kind: "home" })}>
          <span className="brand-dot"><Icon name="play" size={15} /></span> Anime<b>3rb</b>
        </button>
        {view.kind !== "watch" && (
          <form className="searchbox" onSubmit={submit}>
            <input
              value={searchInputValue}
              onChange={(event) => updateSearchInput(event.target.value)}
              placeholder="Search anime…"
              aria-label="Search"
            />
            <button type="submit" aria-label="Search">
              <Icon name="arrowRight" size={18} />
            </button>
          </form>
        )}
        <nav className="topnav">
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
              { kind: "browse", page: 1 },
              view.kind === "browse" ? "replace" : "push",
            )}
          >
            Browse
          </button>
        </nav>
      </header>

      <main>
        {view.kind === "home" && (
          <HomeScreen
            open={openCard}
            resume={(url, play) => go({ kind: "watch", url, number: play })}
          />
        )}
        {view.kind === "search" && <SearchScreen query={view.query} open={openCard} />}
        {view.kind === "browse" && (
          <BrowseScreen
            page={view.page}
            open={openCard}
            onPage={(page) => go({ kind: "browse", page }, "replace")}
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
