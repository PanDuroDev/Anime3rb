/**
 * Merges the search results of several providers into one list, with each
 * title once. The same film or series is listed by most providers under a
 * slightly different name ("فيلم The Dark Knight 2008 مترجم" on one site,
 * "The Dark Knight" on another), so titles are compared by a signature: the
 * title words without type labels, release words, quality tags, the year and
 * season markers, with Arabic spelling variants and Latin accents folded.
 *
 * Grouping is deliberately conservative: two cards join only when their
 * signatures agree on the words, the season, dubbing and the episode, their
 * years do not conflict, and they come from different providers. A missed
 * merge shows a title twice; a wrong merge would hide one.
 */

import type { Card } from "./api";
import { cleanSearchText } from "./search-text";

export type TitleSignature = {
  /** Folded title words. Latin words win when the title mixes scripts. */
  key: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  dubbed: boolean;
};

/** One provider's card for a grouped title. */
export type SearchOption = {
  providerId: string;
  card: Card;
  /** The card's position in its provider's own ranked list. */
  rank: number;
};

export type SearchGroup = {
  /** Stable for the same cards; used as a React key. */
  id: string;
  /** The option a click on the title opens. */
  primary: SearchOption;
  /** Every provider's option, primary first. */
  options: SearchOption[];
  signature: TitleSignature;
};

export type ProviderResults = {
  providerId: string;
  cards: readonly Card[];
};

/** Type labels, release words and quality tags that sites add around a title. */
const NOISE_WORDS = new Set([
  // Arabic type labels and release words (already spelling-folded).
  "فيلم", "افلام", "مسلسل", "مسلسلات", "انمي", "انيمي", "كرتون", "برنامج",
  "مترجم", "مترجمه", "مترجمين", "اون", "لاين", "اونلاين", "مشاهده", "تحميل", "كامل", "كامله",
  "بجوده", "عاليه", "حصريا", "والاخير", "والاخيره", "الاخير", "الاخيره",
  // Latin release words and quality tags.
  "online", "watch", "download", "full", "hd", "fhd", "uhd", "4k", "1080p", "720p", "480p", "360p",
  "bluray", "brrip", "webrip", "web", "dl", "hdrip", "dvdrip", "hdtv", "subbed", "sub", "complete",
]);

const DUB_WORDS = new Set(["مدبلج", "مدبلجه", "dubbed", "dub"]);
const SEASON_WORDS = new Set(["season", "الموسم", "موسم", "الجزء"]);
const EPISODE_WORDS = new Set(["episode", "ep", "الحلقه", "حلقه"]);

/** Arabic ordinals after spelling folding (الأول → الاول). */
const ARABIC_ORDINALS: Record<string, number> = {
  "الاول": 1, "الثاني": 2, "الثالث": 3, "الرابع": 4, "الخامس": 5,
  "السادس": 6, "السابع": 7, "الثامن": 8, "التاسع": 9, "العاشر": 10,
};
const LATIN_ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

/** Hamza seats, alef maqsura, taa marbuta and Persian letters folded together. */
function foldArabic(text: string): string {
  return text
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/[ئىی]/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ک/g, "ك");
}

/** Lower case, no accents or Arabic marks, punctuation as spaces. */
export function foldTitleText(text: string): string {
  const folded = foldArabic(cleanSearchText(text))
    .normalize("NFKD")
    // Latin accents; Arabic combining marks are already gone.
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`]/g, "");
  return folded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function numberWord(word: string | undefined): number | null {
  if (!word) return null;
  if (/^\d{1,3}$/.test(word)) return Number(word);
  const ordinal = word.match(/^(\d{1,3})(?:st|nd|rd|th)$/);
  if (ordinal) return Number(ordinal[1]);
  return ARABIC_ORDINALS[word] ?? LATIN_ORDINALS[word] ?? null;
}

const LATIN = /[a-z]/;
const ARABIC = /[؀-ۿ]/;

/** The comparable signature of a card title. */
export function titleSignature(name: string, episode?: number | null): TitleSignature {
  const words = foldTitleText(name).split(" ").filter(Boolean);
  const kept: string[] = [];
  let season: number | null = null;
  let parsedEpisode: number | null = null;
  let year: number | null = null;
  let dubbed = false;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const next = words[index + 1];
    if (SEASON_WORDS.has(word)) {
      const value = numberWord(next);
      if (value !== null) {
        season = value;
        index += 1;
        continue;
      }
      kept.push(word);
      continue;
    }
    // "2nd season", "second season"
    if (next === "season" && numberWord(word) !== null && !/^\d{4}$/.test(word)) {
      season = numberWord(word);
      index += 1;
      continue;
    }
    const short = word.match(/^s(\d{1,2})(?:e(\d{1,4}))?$/);
    if (short) {
      season = Number(short[1]);
      if (short[2]) parsedEpisode = Number(short[2]);
      continue;
    }
    if (EPISODE_WORDS.has(word)) {
      const value = numberWord(next);
      if (value !== null) {
        parsedEpisode = value;
        index += 1;
      }
      continue;
    }
    if (DUB_WORDS.has(word)) {
      dubbed = true;
      continue;
    }
    if (NOISE_WORDS.has(word)) continue;
    if (/^(19|20)\d{2}$/.test(word)) {
      year = Number(word);
      continue;
    }
    kept.push(word);
  }

  // A mixed title ("انمي Naruto الحلقة 220") is compared by its Latin words,
  // which is how most sites name foreign works.
  const latin = kept.filter((word) => LATIN.test(word) || (/^\d+$/.test(word) && !ARABIC.test(word)));
  let titleWords = kept.some((word) => LATIN.test(word)) ? latin : kept;
  // A title that is only a year ("1917") keeps it.
  if (titleWords.length === 0 && year !== null) {
    titleWords = [String(year)];
    year = null;
  }

  return {
    key: titleWords.join(" "),
    year,
    season,
    episode: episode ?? parsedEpisode,
    dubbed,
  };
}

function bucketKey(signature: TitleSignature): string {
  return [
    signature.key,
    signature.season ?? "",
    signature.episode ?? "",
    signature.dubbed ? "dub" : "",
  ].join("\u0000");
}

function yearsAgree(a: number | null, b: number | null): boolean {
  return a === null || b === null || a === b;
}

type Building = {
  options: SearchOption[];
  signature: TitleSignature;
  order: number;
};

export type GroupOptions = {
  /** The query, so titles that name it come first when providers are mixed. */
  query?: string;
  /** Provider whose option a group opens when it has one (the Settings choice). */
  preferredProvider?: string;
};

/**
 * Groups the cards of every provider. `results` is in provider order; each
 * list keeps its provider's own ranking. Groups come in the order their
 * best-ranked card appears when the lists are read side by side (every
 * provider's first card, then every second card…). With more than one
 * provider, titles that contain the whole query move to the front.
 */
export function groupSearchResults(
  results: readonly ProviderResults[],
  { query, preferredProvider }: GroupOptions = {},
): SearchGroup[] {
  const buckets = new Map<string, Building[]>();
  const groups: Building[] = [];
  const longest = Math.max(0, ...results.map((result) => result.cards.length));

  for (let rank = 0; rank < longest; rank += 1) {
    for (const { providerId, cards } of results) {
      const card = cards[rank];
      if (!card) continue;
      const signature = titleSignature(card.name, card.episode ?? null);
      const option: SearchOption = { providerId, card, rank };
      // A title with no usable words is never merged.
      const key = signature.key ? bucketKey(signature) : `\u0001${providerId}\u0000${card.url}`;
      const bucket = buckets.get(key) ?? [];
      const match = signature.key
        ? bucket.find((group) =>
          yearsAgree(group.signature.year, signature.year) &&
          !group.options.some((existing) => existing.providerId === providerId))
        : undefined;
      if (match) {
        match.options.push(option);
        if (match.signature.year === null) match.signature = { ...match.signature, year: signature.year };
        continue;
      }
      const group: Building = { options: [option], signature, order: groups.length };
      bucket.push(group);
      buckets.set(key, bucket);
      groups.push(group);
    }
  }

  const mixed = results.filter((result) => result.cards.length > 0).length > 1;
  const queryKey = mixed && query ? titleSignature(query).key : "";
  const namesQuery = (group: Building) =>
    queryKey !== "" && ` ${group.signature.key} `.includes(` ${queryKey} `);
  const ordered = queryKey
    ? [...groups].sort((a, b) => Number(namesQuery(b)) - Number(namesQuery(a)) || a.order - b.order)
    : groups;

  return ordered.map((group) => {
    const preferred = preferredProvider
      ? group.options.find((option) => option.providerId === preferredProvider)
      : undefined;
    const primary = preferred ?? group.options[0];
    const options = [primary, ...group.options.filter((option) => option !== primary)];
    return {
      id: options.map((option) => `${option.providerId}:${option.card.url}`).sort().join("|"),
      primary,
      options,
      signature: group.signature,
    };
  });
}

/** The card a group shows: the primary option's, with a poster borrowed if it has none. */
export function groupCard(group: SearchGroup): Card {
  const card = group.primary.card;
  if (card.image) return card;
  const image = group.options.find((option) => option.card.image)?.card.image;
  return image ? { ...card, image } : card;
}
