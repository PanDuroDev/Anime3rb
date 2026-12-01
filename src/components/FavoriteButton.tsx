import { useState } from "react";
import {
  addAnimeToCollection,
  hasAnimeInCollection,
  removeAnimeFromCollection,
  type LibraryAnimeInput,
} from "../lib/personal-library";
import { usePersonalLibrary } from "../lib/use-personal-library";

type FavoriteButtonProps = {
  anime: LibraryAnimeInput;
  className?: string;
  labelled?: boolean;
};

export default function FavoriteButton({
  anime,
  className = "",
  labelled = false,
}: FavoriteButtonProps) {
  const library = usePersonalLibrary();
  const [saveFailed, setSaveFailed] = useState(false);
  const isFavorite = hasAnimeInCollection(library, "favorites", anime.url);
  const label = isFavorite
    ? "Remove " + anime.name + " from Favorites"
    : "Add " + anime.name + " to Favorites";

  const toggle = () => {
    setSaveFailed(false);
    const saved = isFavorite
      ? removeAnimeFromCollection("favorites", anime.url)
      : addAnimeToCollection("favorites", anime);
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
