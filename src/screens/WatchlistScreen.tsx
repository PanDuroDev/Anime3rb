import { useMemo } from "react";
import { Img } from "../components/Img";
import { Icon } from "../components/Icon";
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
        {items.length > 0 && (
          <span className="count library-count" aria-live="polite" aria-atomic="true">
            {items.length === 1 ? "1 title" : `${items.length} titles`}
          </span>
        )}
      </header>
      {items.length ? (
        <div className="grid watchlist-grid">
          {items.map((item: PersonalLibraryRecord) => (
            <article className="watchlist-entry" key={JSON.stringify([item.providerId, item.mediaId])}>
              <button
                className="watchlist-open card"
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
                  <span className="poster-caption">
                    <span className="card-name watchlist-entry-title" dir="auto" title={item.name}>{item.name}</span>
                  </span>
                </span>
              </button>
              <button
                className="watchlist-remove"
                type="button"
                aria-label={"Remove " + item.name + " from Watchlist"}
                title="Remove from Watchlist"
                onClick={() => library.remove("watchlist", item)}
              >
                <Icon name="close" size={14} />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state watchlist-empty" role="status">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="bookmark" size={22} /></span>
          <h2>Your Watchlist is empty</h2>
          <p>Save anime to watch later.</p>
          <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>
        </div>
      )}
    </section>
  );
}
