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
  keyFor?: (item: T) => string | null,
): Promise<T[]> {
  if (items.length === 0) return [];

  const results = items.map((item) => ({ item, adult: false }));
  let cursor = 0;
  const workerCount = Math.min(items.length, Math.max(1, Math.floor(concurrency) || 1));

  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      const key = keyFor?.(items[index]) ?? null;
      const remembered = key === null ? undefined : cachedMaturityVerdict(key);
      if (remembered !== undefined) {
        results[index].adult = remembered;
        continue;
      }
      try {
        const metadata = await getMetadata(items[index]);
        results[index].adult = isLabeledAdultContent(metadata);
        if (key !== null && metadata) rememberMaturityVerdict(key, results[index].adult);
      } catch {
        // An outage is unknown metadata, not an adult label.
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results.filter((entry) => !entry.adult).map((entry) => entry.item);
}

/**
 * Verdicts are remembered on the device. They used to live only in memory, so
 * every launch waited for a Kitsu lookup per card before Home showed anything.
 * Only real answers are kept: a failed lookup is asked again next time.
 */
const MATURITY_CACHE_KEY = "a3:device:maturity-verdicts";
const MATURITY_CACHE_LIMIT = 3000;
const MATURITY_CACHE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
type VerdictCache = Map<string, { adult: boolean; at: number }>;
let verdictCache: VerdictCache | null = null;

function loadVerdicts(): VerdictCache {
  if (verdictCache) return verdictCache;
  verdictCache = new Map();
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MATURITY_CACHE_KEY) ?? "[]");
    if (Array.isArray(parsed)) {
      const now = Date.now();
      for (const row of parsed) {
        if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "boolean" || typeof row[2] !== "number") continue;
        if (now - row[2] > MATURITY_CACHE_MAX_AGE) continue;
        verdictCache.set(row[0], { adult: row[1], at: row[2] });
      }
    }
  } catch {
    // A damaged or unavailable cache only costs fresh lookups.
  }
  return verdictCache;
}

let saveScheduled = false;
function saveVerdicts(): void {
  if (saveScheduled) return;
  saveScheduled = true;
  queueMicrotask(() => {
    saveScheduled = false;
    const cache = loadVerdicts();
    const rows = [...cache.entries()]
      .sort((left, right) => right[1].at - left[1].at)
      .slice(0, MATURITY_CACHE_LIMIT)
      .map(([key, value]) => [key, value.adult, value.at]);
    try {
      localStorage.setItem(MATURITY_CACHE_KEY, JSON.stringify(rows));
    } catch {
      // The cache is an optimisation; a full device just skips it.
    }
  });
}

export function cachedMaturityVerdict(key: string): boolean | undefined {
  return loadVerdicts().get(key)?.adult;
}

export function rememberMaturityVerdict(key: string, adult: boolean): void {
  loadVerdicts().set(key, { adult, at: Date.now() });
  saveVerdicts();
}

/**
 * The items remembered as suitable, when verdicts are remembered for at least
 * this share of the list, else null. Items without one are left out.
 */
export function filterFromRememberedVerdicts<T>(
  items: readonly T[],
  keyFor: (item: T) => string | null,
  share = 1,
): T[] | null {
  const visible: T[] = [];
  let unknown = 0;
  for (const item of items) {
    const key = keyFor(item);
    const adult = key === null ? false : cachedMaturityVerdict(key);
    if (adult === undefined) unknown += 1;
    else if (!adult) visible.push(item);
  }
  return items.length - unknown >= items.length * share ? visible : null;
}

export function resetMaturityVerdictsForTests(): void {
  verdictCache = null;
}
