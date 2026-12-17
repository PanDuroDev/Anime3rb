import { CardGrid } from "../components/anime/Catalog";
import { countOf } from "../lib/text";
import { usePersonalLibrary } from "../lib/use-personal-library";
import { BrowseButton, EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/Heading";

export default function FavoritesScreen({ open, onBrowse }: { open: (url: string) => void; onBrowse?: () => void }) {
  const items = usePersonalLibrary().entries.filter((record) => record.lists.includes("favorites"));
  return (
    <section className="results favorites-page" aria-labelledby="favorites-heading">
      <PageHeader id="favorites-heading" title="Favorites" count={items.length > 0 && countOf(items.length, "title")} />
      {items.length ? (
        <CardGrid items={items} open={open} />
      ) : (
        <EmptyState icon="heart" title="No favorites yet" actions={onBrowse && <BrowseButton onClick={onBrowse} />}>
          Save an anime from its card or details page and it will appear here.
        </EmptyState>
      )}
    </section>
  );
}
