import { useCallback, useEffect, useState } from "react";
import {
  addPersonalLibraryRecord,
  canonicalAnimeLibraryUrl,
  PERSONAL_LIBRARY_STORAGE_KEY,
  readPersonalLibrary,
  removePersonalLibraryRecord,
  updatePersonalLibraryRecord,
  type PersonalLibraryList,
  type PersonalLibraryRecord,
} from "./personal-library";

export type PersonalLibraryAnime = {
  url: string;
  name?: string;
  image?: string;
};

const CHANGE_EVENT = "anime3rb:personal-library-change";

function fallbackTitle(url: string): string {
  const canonical = canonicalAnimeLibraryUrl(url);
  const slug = canonical?.split("/").pop() ?? "saved anime";
  return slug.replace(/-/g, " ");
}

function includesList(
  entries: readonly PersonalLibraryRecord[],
  collection: PersonalLibraryList,
  url: string
): boolean {
  const canonical = canonicalAnimeLibraryUrl(url);
  return Boolean(canonical && entries.some(entry =>
    entry.url === canonical && entry.lists.includes(collection)
  ));
}

export function usePersonalLibrary() {
  const [entries, setEntries] = useState<PersonalLibraryRecord[]>(readPersonalLibrary);
  const refresh = useCallback(() => setEntries(readPersonalLibrary()), []);

  useEffect(() => {
    const onChange = () => refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== PERSONAL_LIBRARY_STORAGE_KEY) return;
      refresh();
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh]);

  const publish = useCallback(() => {
    refresh();
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [refresh]);

  const add = useCallback((
    collection: PersonalLibraryList,
    anime: PersonalLibraryAnime
  ) => {
    try {
      addPersonalLibraryRecord({
        url: anime.url,
        name: anime.name?.trim() || fallbackTitle(anime.url),
        image: anime.image || "",
        lists: [collection],
      });
      publish();
      return true;
    } catch {
      return false;
    }
  }, [publish]);

  const remove = useCallback((
    collection: PersonalLibraryList,
    url: string
  ) => {
    try {
      const canonical = canonicalAnimeLibraryUrl(url);
      if (!canonical) return false;
      const entry = readPersonalLibrary().find(item => item.url === canonical);
      if (!entry || !entry.lists.includes(collection)) return true;

      const remainingLists = entry.lists.filter(item => item !== collection);
      if (remainingLists.length) {
        updatePersonalLibraryRecord(canonical, { lists: remainingLists });
      } else {
        removePersonalLibraryRecord(canonical);
      }
      publish();
      return true;
    } catch {
      return false;
    }
  }, [publish]);

  const has = useCallback((
    collection: PersonalLibraryList,
    url: string
  ) => includesList(entries, collection, url), [entries]);

  return { entries, add, remove, has };
}
