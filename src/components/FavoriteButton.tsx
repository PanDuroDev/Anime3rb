import { useState } from "react";
import {
  addFavorite,
  hasFavorite,
  removeFavorite,
  usePersonalLibrary,
  type FavoriteAnime,
} from "../lib/use-personal-library";

type FavoriteButtonProps = {
  anime: FavoriteAnime;
  className?: string;
  labelled?: boolean;
};

export default function FavoriteButton({
  anime,
  className = "",
  labelled = false,
}: FavoriteButtonProps) {
  const records = usePersonalLibrary();
  const [saveFailed, setSaveFailed] = useState(false);
  const isFavorite = hasFavorite(records, anime.url);
  const title = anime.name.trim() || "this anime";
  const label = isFavorite
    ? "Remove " + title + " from Favorites"
    : "Add " + title + " to Favorites";

  const toggle = () => {
    setSaveFailed(false);
    const saved = isFavorite ? removeFavorite(anime.url) : addFavorite(anime);
    if (!saved) setSaveFailed(true);
  };

  return (
    <>
      <button
        className={["favorite-toggle", className].filter(Boolean).join(" ")}
        type="button"
        aria-label={label}
        aria-pressed={isFavorite}
        title={label}
        onClick={toggle}
      >
        {labelled ? (isFavorite ? "Remove from Favorites" : "Add to Favorites") : (
          <span aria-hidden="true">{isFavorite ? "♥" : "♡"}</span>
        )}
      </button>
      {saveFailed && (
        <span className="sr-only" role="alert">
          Favorites could not be saved on this device.
        </span>
      )}
    </>
  );
}
