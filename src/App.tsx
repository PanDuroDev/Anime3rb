import { useState, type FormEvent } from "react";
import UpdateBanner from "./components/UpdateBanner";
import { Icon } from "./components/Icon";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "./lib/episode-url";
import HomeScreen from "./screens/HomeScreen";
import SearchScreen from "./screens/SearchScreen";
import BrowseScreen from "./screens/BrowseScreen";
import AnimeScreen from "./screens/AnimeScreen";
import WatchScreen from "./screens/WatchScreen";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string }
  | { kind: "browse"; page: number }
  | { kind: "anime"; url: string }
  | { kind: "watch"; url: string; number: number };

export default function App() {
  const [view, setView] = useState<View>({ kind: "home" });
  const [query, setQuery] = useState("");

  const go = (next: View) => {
    setView(next);
    window.scrollTo({ top: 0 });
  };

  // Home rails mix episodes and titles: an episode card goes straight to the watch page.
  const openCard = (url: string) => {
    if (url.includes("/episode/")) {
      go({ kind: "watch", url: animeUrlFor(url), number: episodeNumber(url) });
    } else {
      go({ kind: "anime", url });
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (text) go({ kind: "search", query: text });
  };

  return (
    <div className="app">
      <header className={`topbar${view.kind === "watch" ? " is-watch" : ""}`}>
        <button className="brand" type="button" onClick={() => go({ kind: "home" })}>
          <span className="brand-dot"><Icon name="play" size={15} /></span> Anime<b>3rb</b>
        </button>
        {view.kind !== "watch" && (
          <form className="searchbox" onSubmit={submit}>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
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
            onClick={() => go({ kind: "browse", page: 1 })}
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
            onPage={(page) => go({ kind: "browse", page })}
          />
        )}
        {view.kind === "anime" && (
          <AnimeScreen
            url={view.url}
            onSelectEpisode={(number) => go({ kind: "watch", url: view.url, number })}
          />
        )}
        {view.kind === "watch" && (
          <WatchScreen
            url={view.url}
            episodeNumber={view.number}
            onSelectEpisode={(number) => go({ kind: "watch", url: view.url, number })}
            onBack={() => go({ kind: "anime", url: view.url })}
          />
        )}
      </main>
      <UpdateBanner />
    </div>
  );
}
