import { useEffect, useState } from "react";
import { CardGrid } from "../components/Catalog";
import {
  listAnimeInCollection,
  type PersonalLibraryState,
} from "../lib/personal-library";
import { usePersonalLibrary } from "../lib/use-personal-library";
import type { Card } from "../lib/api";

export default function FavoritesScreen({ open }: { open: (url: string) => void }) {
  const library: PersonalLibraryState = usePersonalLibrary();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <section className="results favorites-page" aria-labelledby="favorites-heading" aria-busy="true">
        <div className="section-head">
          <h1 id="favorites-heading">Favorites</h1>
        </div>
        <p className="favorites-loading" role="status">Loading favorites…</p>
      </section>
    );
  }

  const items: Card[] = listAnimeInCollection(library, "favorites").map((record) => ({
    name: record.name,
    url: record.url,
    image: record.image,
  }));

  return (
    <section className="results favorites-page" aria-labelledby="favorites-heading" aria-busy="false">
      <div className="section-head">
        <h1 id="favorites-heading">Favorites</h1>
        <span className="count">{items.length}</span>
      </div>
      {items.length ? (
        <CardGrid items={items} open={open} />
      ) : (
        <div className="empty-state favorites-empty" role="status">
          <h2>No favorites yet</h2>
          <p>Save an anime from its card or details page and it will appear here.</p>
        </div>
      )}
    </section>
  );
}
