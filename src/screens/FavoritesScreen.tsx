import { useEffect, useState } from "react";
import { CardGrid } from "../components/Catalog";
import { usePersonalLibrary } from "../lib/use-personal-library";
import type { Card } from "../lib/api";
import { Icon } from "../components/Icon";

export default function FavoritesScreen({ open, onBrowse }: { open: (url: string) => void; onBrowse?: () => void }) {
  const library = usePersonalLibrary();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <section className="results favorites-page" aria-labelledby="favorites-heading" aria-busy="true">
        <header className="library-section-head">
          <div className="library-heading-copy">
            <h1 id="favorites-heading">Favorites</h1>
          </div>
        </header>
        <div className="empty-state compact favorites-loading" role="status" aria-busy="true">
          <span className="skeleton-line favorites-loading-mark" aria-hidden="true" />
          <p>Loading favorites…</p>
        </div>
      </section>
    );
  }

  const items: Card[] = library.entries
    .filter((record) => record.lists.includes("favorites"))
    .map((record) => ({
      name: record.name,
      url: record.url,
      image: record.image,
      providerId: record.providerId,
      mediaId: record.mediaId,
      canonicalWorkId: record.canonicalWorkId,
    }));

  return (
    <section className="results favorites-page" aria-labelledby="favorites-heading" aria-busy="false">
      <header className="library-section-head">
        <div className="library-heading-copy">
          <h1 id="favorites-heading">Favorites</h1>
        </div>
        {items.length > 0 && (
          <span className="count library-count" aria-live="polite" aria-atomic="true">
            {items.length === 1 ? "1 title" : `${items.length} titles`}
          </span>
        )}
      </header>
      {items.length ? (
        <CardGrid items={items} open={open} />
      ) : (
        <div className="empty-state favorites-empty" role="status">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="heart" size={22} /></span>
          <h2>No favorites yet</h2>
          <p>Save an anime from its card or details page and it will appear here.</p>
          {onBrowse && <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>}
        </div>
      )}
    </section>
  );
}
