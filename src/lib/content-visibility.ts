import type { AnimeMetadata } from "./api";

export type MaturityMetadata = Pick<
  AnimeMetadata,
  "provider" | "providerId" | "ageRating" | "maturityRating" | "nsfw"
>;

const KITSU_ADULT_RATINGS = new Set(["R18"]);

/**
 * Only explicit source facts can classify a title as adult.
 * Kitsu's R18 label is kept in its own rating system; generic "R" labels and
 * labels from other sources are not translated across regions.
 */
export function isLabeledAdultContent(
  metadata: MaturityMetadata | null | undefined,
): boolean {
  if (!metadata) return false;
  if (metadata.nsfw === true) return true;

  const rating = metadata.maturityRating;
  if (rating) {
    const source = rating.source.trim().toLocaleLowerCase();
    const sourceId = rating.sourceId.trim();
    if (
      source !== "kitsu" ||
      metadata.provider.trim().toLocaleLowerCase() !== source ||
      !sourceId ||
      metadata.providerId !== sourceId
    ) return false;
    return KITSU_ADULT_RATINGS.has(rating.value.trim().toLocaleUpperCase());
  }

  // Compatibility for older provider payloads that expose only ageRating.
  return metadata.provider.trim().toLocaleLowerCase() === "kitsu" &&
    typeof metadata.ageRating === "string" &&
    KITSU_ADULT_RATINGS.has(metadata.ageRating.trim().toLocaleUpperCase());
}

/** Unknown ratings and lookup failures stay visible instead of being guessed. */
export async function filterLabeledAdultItems<T>(
  items: readonly T[],
  getMetadata: (item: T) => Promise<MaturityMetadata | null>,
  concurrency = 4,
): Promise<T[]> {
  if (items.length === 0) return [];

  const results = items.map((item) => ({ item, adult: false }));
  let cursor = 0;
  const workerCount = Math.min(items.length, Math.max(1, Math.floor(concurrency) || 1));

  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index].adult = isLabeledAdultContent(await getMetadata(items[index]));
      } catch {
        // An outage is unknown metadata, not an adult label.
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results.filter((entry) => !entry.adult).map((entry) => entry.item);
}
