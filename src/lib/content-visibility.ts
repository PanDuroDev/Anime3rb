import type { AnimeMetadata } from "./api";

export type MaturityMetadata = Pick<
  AnimeMetadata,
  "provider" | "ageRating" | "maturityRating" | "nsfw"
>;

// Kitsu's explicit 18+ labels are not translated from similarly named ratings
// supplied by another country or provider. A generic "R" remains unclassified.
const KITSU_ADULT_RATINGS = new Set(["R18", "R18+"]);

export function isLabeledAdultContent(
  metadata: MaturityMetadata | null | undefined,
): boolean {
  if (!metadata) return false;
  if (metadata.nsfw === true) return true;

  const normalized = metadata.maturityRating;
  if (normalized) {
    return normalized.source.trim().toLocaleLowerCase() === "kitsu" &&
      KITSU_ADULT_RATINGS.has(normalized.value.trim().toLocaleUpperCase());
  }

  // Compatibility with older metadata payloads that predate maturityRating.
  return metadata.provider.trim().toLocaleLowerCase() === "kitsu" &&
    typeof metadata.ageRating === "string" &&
    KITSU_ADULT_RATINGS.has(metadata.ageRating.trim().toLocaleUpperCase());
}

/** Unknown ratings and provider failures remain unclassified, never fabricated. */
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
        // An unavailable provider response does not fabricate a maturity label.
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results.filter((entry) => !entry.adult).map((entry) => entry.item);
}
