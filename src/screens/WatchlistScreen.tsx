import { Img } from "../components/Img";
import { Icon } from "../ui/Icon";
import { countOf } from "../lib/text";
import { usePersonalLibrary, useWatchlist } from "../lib/use-personal-library";
import { isOpenableProvider } from "../lib/media-identity";
import { BrowseButton, EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/Heading";
import { Poster } from "../ui/Poster";

export default function WatchlistScreen({
  open,
  onBrowse,
}: {
  open: (url: string) => void;
  onBrowse: () => void;
}) {
  const library = usePersonalLibrary();
  const items = useWatchlist();

  return (
    <section className="results watchlist-page" aria-labelledby="watchlist-heading">
      <PageHeader id="watchlist-heading" title="Watchlist" count={items.length > 0 && countOf(items.length, "title")} />
      {items.length ? (
        <div className="grid watchlist-grid">
          {items.map((item) => (
            <article className="watchlist-entry" key={JSON.stringify([item.providerId, item.mediaId])}>
              <button
                className="watchlist-open card"
                type="button"
                aria-label={"Open " + item.name}
                disabled={!isOpenableProvider(item.providerId)}
                onClick={() => open(item.url)}
              >
                <Poster art={<Img src={item.image} alt={"Poster for " + item.name} />} name={item.name} />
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
        <EmptyState icon="bookmark" title="Your Watchlist is empty" actions={<BrowseButton onClick={onBrowse} />}>
          Save anime to watch later.
        </EmptyState>
      )}
    </section>
  );
}
