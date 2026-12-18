import { useEffect, useState } from "react";
import { animeMetadata, type AnimeMetadata, type Card } from "../../lib/api";
import { englishOr } from "../../lib/english-text";
import { usePersonalLibrary } from "../../lib/use-personal-library";
import { watchlistAnimeForCard } from "./Catalog";
import { Icon } from "../../ui/Icon";
import { Img } from "../Img";

const KITSU_IMAGE = /^https:\/\/media\.kitsu\.(app|io)\//;
const STATUS_LABELS: Record<string, string> = {
  current: "Airing",
  finished: "Finished",
  upcoming: "Upcoming",
};

/**
 * The large featured title at the top of Home, like the spotlight banner in
 * anime streaming apps: wide artwork, title, a short synopsis and actions.
 */
export function HomeSpotlight({ item, onOpen }: { item: Card; onOpen: (item: Card) => void }) {
  const [metadata, setMetadata] = useState<AnimeMetadata | null>(null);
  const library = usePersonalLibrary();
  const saved = watchlistAnimeForCard(item);
  const inWatchlist = saved ? library.has("watchlist", saved) : false;

  useEffect(() => {
    let live = true;
    setMetadata(null);
    animeMetadata(item.url, item.name)
      .then((value) => { if (live) setMetadata(value); })
      .catch(() => {});
    return () => { live = false; };
  }, [item.url, item.name]);

  const banner = metadata?.banner && KITSU_IMAGE.test(metadata.banner) ? metadata.banner : null;
  const synopsis = englishOr(metadata?.synopsis, "");
  const facts = [
    metadata?.year ? String(metadata.year) : null,
    metadata?.status ? STATUS_LABELS[metadata.status] ?? null : null,
    typeof metadata?.score === "number" ? `${(metadata.score / 10).toFixed(1)} / 10` : null,
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <section className={`home-spotlight${banner ? " has-banner" : ""}`} aria-labelledby="home-spotlight-title">
      <div className="home-spotlight-art" aria-hidden="true">
        {banner
          ? <img src={banner} alt="" referrerPolicy="no-referrer" />
          : <Img src={item.image} fallbackSrc={metadata?.poster} className="home-spotlight-blur" />}
      </div>
      <div className="home-spotlight-poster" aria-hidden="true">
        <Img src={item.image} fallbackSrc={metadata?.poster} />
      </div>
      <div className="home-spotlight-copy">
        <p className="home-spotlight-eyebrow">Spotlight</p>
        <h2 id="home-spotlight-title" dir="auto">{item.name}</h2>
        {facts.length > 0 && (
          <p className="home-spotlight-facts">
            {facts.map((fact) => <span key={fact}>{fact}</span>)}
          </p>
        )}
        {synopsis && <p className="home-spotlight-synopsis">{synopsis}</p>}
        <div className="home-spotlight-actions">
          <button className="primary" type="button" onClick={() => onOpen(item)}>
            <Icon name="play" size={16} /> Watch now
          </button>
          {saved && (
            <button
              className="ghost"
              type="button"
              aria-pressed={inWatchlist}
              onClick={() => (inWatchlist ? library.remove("watchlist", saved) : library.add("watchlist", saved))}
            >
              <Icon name={inWatchlist ? "check" : "plus"} size={16} />
              {inWatchlist ? "In Watchlist" : "Add to Watchlist"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
