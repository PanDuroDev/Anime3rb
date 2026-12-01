import { useEffect, useState } from "react";
import {
  addPersonalLibraryRecord,
  canonicalAnimeLibraryUrl,
  readPersonalLibrary,
  removePersonalLibraryRecord,
  updatePersonalLibraryRecord,
  type PersonalLibraryRecord,
} from "./personal-library";

export type FavoriteAnime = {
  url: string;
  name: string;
  image?: string;
};

const listeners = new Set<() => void>();

function notifySubscribers(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A rendering subscriber must not block the remaining views.
    }
  }
}

/** React adapter over the shared storage contract; the data model itself stays framework-independent. */
export function usePersonalLibrary(): PersonalLibraryRecord[] {
  const [records, setRecords] = useState(readPersonalLibrary);

  useEffect(() => {
    const refresh = () => setRecords(readPersonalLibrary());
    listeners.add(refresh);
    return () => {
      listeners.delete(refresh);
    };
  }, []);

  return records;
}

export function hasFavorite(
  records: readonly PersonalLibraryRecord[],
  url: string,
): boolean {
  const canonicalUrl = canonicalAnimeLibraryUrl(url);
  return canonicalUrl !== null && records.some(
    (record) => record.url === canonicalUrl && record.lists.includes("favorites"),
  );
}

export function addFavorite(anime: FavoriteAnime): boolean {
  try {
    addPersonalLibraryRecord({
      url: anime.url,
      name: anime.name,
      image: anime.image ?? "",
      lists: ["favorites"],
    });
    notifySubscribers();
    return true;
  } catch {
    return false;
  }
}

/** Remove only the Favorites membership, preserving any other collection membership. */
export function removeFavorite(url: string): boolean {
  const canonicalUrl = canonicalAnimeLibraryUrl(url);
  if (!canonicalUrl) return false;

  const existing = readPersonalLibrary().find((record) => record.url === canonicalUrl);
  if (!existing || !existing.lists.includes("favorites")) return true;

  const remainingLists = existing.lists.filter((list) => list !== "favorites");
  try {
    if (remainingLists.length > 0) {
      updatePersonalLibraryRecord(canonicalUrl, { lists: remainingLists });
    } else {
      removePersonalLibraryRecord(canonicalUrl);
    }
    notifySubscribers();
    return true;
  } catch {
    return false;
  }
}
