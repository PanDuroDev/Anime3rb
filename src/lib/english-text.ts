import { providerDefinition } from "./provider-definitions";

/**
 * The interface is English-only. Anime3rb's catalog is English too, so Arabic
 * text from it (older saved history, descriptions, episode subtitles) is
 * replaced by an English fallback instead of being shown. Other providers
 * (TopCinema, Akwam, ArabSeed, Ahwak TV, Qissat Eshq) write their titles,
 * descriptions and genres in Arabic, so their text is shown as it is; render
 * it with `dir="auto"`.
 */
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function hasArabic(text: string | null | undefined): boolean {
  return !!text && ARABIC_SCRIPT.test(text);
}

/**
 * Whether Arabic text from this provider is hidden: true for anime catalogs
 * (Anime3rb) and for items with no provider id, which come from Anime3rb.
 * Providers this build does not know, and old rows saved as "legacy", keep
 * their text, since showing it beats an "Unknown" label.
 */
export function englishOnlyProvider(providerId?: string | null): boolean {
  if (!providerId) return true;
  return providerDefinition(providerId)?.anime ?? false;
}

/** The text when it can be shown for this provider, otherwise the fallback. */
export function englishOr(
  text: string | null | undefined,
  fallback: string,
  providerId?: string | null,
): string {
  const value = text?.trim() ?? "";
  return value && !(englishOnlyProvider(providerId) && hasArabic(value)) ? value : fallback;
}

/**
 * Provider description, or Kitsu's English synopsis when the provider's is
 * missing or (for Anime3rb) Arabic.
 */
export function englishDescription(
  description: string | null | undefined,
  synopsis: string | null | undefined,
  providerId?: string | null,
): string {
  return englishOr(description, englishOr(synopsis, ""), providerId);
}

/** Episode label for saved names such as an Arabic "Episode 5" from older data. */
export function englishEpisodeName(
  name: string | null | undefined,
  number?: number | null,
  providerId?: string | null,
): string {
  const fallback = typeof number === "number" && Number.isFinite(number) ? `Episode ${number}` : "Episode";
  return englishOr(name, fallback, providerId);
}

/** Western digits for Arabic-Indic and Persian digits typed into number searches. */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/** Genre labels to show: for Anime3rb only English ones, for other providers all of them. */
export function englishGenres(
  genres: readonly string[] | null | undefined,
  providerId?: string | null,
): string[] {
  const englishOnly = englishOnlyProvider(providerId);
  return (genres ?? []).filter((genre) => genre.trim() && !(englishOnly && hasArabic(genre)));
}
