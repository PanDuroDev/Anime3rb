/**
 * The interface is English-only. Provider text that still arrives in Arabic
 * script (older saved history, descriptions, episode subtitles) is replaced by
 * an English fallback instead of being shown.
 */
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function hasArabic(text: string | null | undefined): boolean {
  return !!text && ARABIC_SCRIPT.test(text);
}

/** The text when it is English, otherwise the fallback. */
export function englishOr(text: string | null | undefined, fallback: string): string {
  const value = text?.trim() ?? "";
  return value && !hasArabic(value) ? value : fallback;
}

/** Provider description, or Kitsu's English synopsis when the provider's is Arabic. */
export function englishDescription(
  description: string | null | undefined,
  synopsis: string | null | undefined,
): string {
  return englishOr(description, englishOr(synopsis, ""));
}

/** Episode label for saved names such as an Arabic "Episode 5" from older data. */
export function englishEpisodeName(name: string | null | undefined, number?: number | null): string {
  const fallback = typeof number === "number" && Number.isFinite(number) ? `Episode ${number}` : "Episode";
  return englishOr(name, fallback);
}

/** Western digits for Arabic-Indic and Persian digits typed into number searches. */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/** Genre labels that are already English; non-English labels are dropped. */
export function englishGenres(genres: readonly string[] | null | undefined): string[] {
  return (genres ?? []).filter((genre) => genre.trim() && !hasArabic(genre));
}
