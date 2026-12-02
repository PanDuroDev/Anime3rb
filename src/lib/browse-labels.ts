/**
 * Provider filter labels come from Anime3rb in Arabic. The option values are
 * stable English slugs, so the interface derives its own English label and the
 * provider text never reaches the screen.
 */
const LABELS: Record<string, string> = {
  tv: "TV",
  ova: "OVA",
  ona: "ONA",
  cm: "CM",
  pv: "PV",
  "tv-special": "TV Special",
  "sci-fi": "Sci-Fi",
  "slice-of-life": "Slice of Life",
  addition_date: "Date added",
  release_date: "Release date",
  rate: "Rating",
};

export function browseOptionLabel(value: string): string {
  if (!value) return "Default";
  const known = LABELS[value];
  if (known) return known;
  return value
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}
