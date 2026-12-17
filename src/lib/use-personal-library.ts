import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addPersonalLibraryRecord,
  findPersonalLibraryRecord,
  PERSONAL_LIBRARY_STORAGE_KEY,
  readPersonalLibrary,
  removePersonalLibraryRecord,
  updatePersonalLibraryRecord,
  type PersonalLibraryList,
  type PersonalLibraryRecord,
  type PersonalLibraryTarget,
} from "./personal-library";
import type { MediaIdentity } from "./media-identity";
import { subscribeAccounts } from "./accounts";

export type PersonalLibraryAnime = MediaIdentity & {
  url: string;
  name?: string;
  image?: string;
};

const CHANGE_EVENT = "anime3rb:personal-library-change";

function fallbackTitle(url: string): string {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const slug = parts.length > 0 ? parts[parts.length - 1] : "saved title";
    return decodeURIComponent(slug).replace(/[-_]/g, " ");
  } catch {
    return "Saved title";
  }
}

function includesList(
  entries: readonly PersonalLibraryRecord[],
  collection: PersonalLibraryList,
  target: PersonalLibraryTarget,
): boolean {
  return Boolean(findPersonalLibraryRecord(entries, target)?.lists.includes(collection));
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
    const unsubscribeAccounts = subscribeAccounts(onChange);
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      unsubscribeAccounts();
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
    content: PersonalLibraryAnime,
  ) => {
    try {
      addPersonalLibraryRecord({
        ...content,
        name: content.name?.trim() || fallbackTitle(content.url),
        image: content.image || "",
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
    target: PersonalLibraryTarget,
  ) => {
    try {
      const entry = findPersonalLibraryRecord(readPersonalLibrary(), target);
      if (!entry || !entry.lists.includes(collection)) return true;

      const remainingLists = entry.lists.filter((item) => item !== collection);
      if (remainingLists.length) {
        updatePersonalLibraryRecord(entry.url, { lists: remainingLists });
      } else {
        removePersonalLibraryRecord(entry);
      }
      publish();
      return true;
    } catch {
      return false;
    }
  }, [publish]);

  const has = useCallback((
    collection: PersonalLibraryList,
    target: PersonalLibraryTarget,
  ) => includesList(entries, collection, target), [entries]);

  return { entries, add, remove, has };
}

/** The Watchlist, the last title added first. */
export function useWatchlist(): PersonalLibraryRecord[] {
  const { entries } = usePersonalLibrary();
  return useMemo(
    () => entries.filter((entry) => entry.lists.includes("watchlist")).sort((left, right) => right.addedAt - left.addedAt),
    [entries],
  );
}
