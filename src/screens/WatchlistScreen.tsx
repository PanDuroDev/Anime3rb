import { useMemo } from "react";
import { Img } from "../components/Img";
import type { PersonalLibraryRecord } from "../lib/personal-library";
import { usePersonalLibrary } from "../lib/use-personal-library";

export default function WatchlistScreen({
  open,
  onBrowse,
}: {
  open: (url: string) => void;
  onBrowse: () => void;
}) {
  const library = usePersonalLibrary();
  const items = useMemo(() =>
    library.entries
      .filter(entry => entry.lists.includes("watchlist"))
      .sort((left, right) => right.addedAt - left.addedAt),
  [library.entries]);

  return (
    <section className="results watchlist-page" aria-labelledby="watchlist-heading">
      <header className="library-section-head">
        <div className="library-heading-copy">
          <h1 id="watchlist-heading">Watchlist</h1>
        </div>
        <span className="count library-count" aria-live="polite" aria-atomic="true">{items.length}</span>
      </header>
      {items.length ? (
        <div className="grid watchlist-grid">
          {items.map((item: PersonalLibraryRecord) => (
            <article className="watchlist-entry" key={JSON.stringify([item.providerId, item.mediaId])}>
              <button
                className="watchlist-open"
                type="button"
                aria-label={"Open " + item.name}
                disabled={item.providerId !== "anime3rb"}
                title={item.providerId !== "anime3rb"
                  ? "Provider-specific navigation is not available yet"
                  : undefined}
                onClick={() => open(item.url)}
              >
                <span className="poster">
                  <Img src={item.image} alt={"Poster for " + item.name} />
                </span>
                <span className="watchlist-entry-title" dir="auto">{item.name}</span>
              </button>
              <p className="watchlist-entry-note">
                Saved on this device. This entry remains available if the upstream title disappears.
              </p>
              <button
                className="ghost watchlist-remove"
                type="button"
                aria-label={"Remove " + item.name + " from Watchlist"}
                onClick={() => library.remove("watchlist", item)}
              >
                Remove
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state watchlist-empty" role="status">
          <h2>Your watchlist is empty</h2>
          <p>Save anime you plan to start or return to later. Your list is stored on this device.</p>
          <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>
        </div>
      )}
    </section>
  );
}
