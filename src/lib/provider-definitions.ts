/**
 * One entry per provider the app can open. URL recognition, saved-item
 * identity and title links all come from this list, so adding a provider is
 * one entry here plus its Rust module and line in `OPTIONAL_PROVIDERS`
 * (src-tauri/src/providers.rs).
 *
 * This module has no runtime imports so node scripts can load it on its own.
 * Each `identityFromUrl` mirrors the provider's Rust `work_id`.
 */

export type ProviderUrlIdentity = {
  mediaId: string;
  playbackItemId?: string;
};

export type ProviderDefinition = {
  id: string;
  name: string;
  /** Anime catalogs get anime wording and anime-only features. */
  anime: boolean;
  /** Browse `type` filter values the provider accepts. */
  catalogTypes: readonly string[];
  /** Exact HTTPS hosts of the provider's title and episode pages. */
  hosts: readonly string[];
  /** The work (and episode, when the URL names one) a page URL points to. */
  identityFromUrl(url: URL): ProviderUrlIdentity | null;
  /** The canonical title URL for a work id, or null for a foreign id. */
  urlFromMediaId(mediaId: string): string | null;
};

const ANIME3RB_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/i;
const WORDPRESS_SLUG = /^[a-z0-9%._~-]{1,512}$/i;

/** A post slug from a WordPress-style root path, or null for a listing. */
function postSlug(url: URL, reserved: ReadonlySet<string>): { slug: string; series: boolean } | null {
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  const series = path.match(/^series\/([^/]+)$/i);
  const slug = series ? series[1] : path;
  if (!WORDPRESS_SLUG.test(slug) || slug.includes("/")) return null;
  if (!series && reserved.has(slug.toLowerCase())) return null;
  return { slug, series: Boolean(series) };
}

const anime3rb: ProviderDefinition = {
  id: "anime3rb",
  name: "Anime3rb",
  anime: true,
  catalogTypes: ["tv", "movie", "ova", "ona", "special", "tv-special", "music", "cm", "pv", "other"],
  hosts: ["anime3rb.com", "www.anime3rb.com"],
  identityFromUrl(url) {
    const title = url.pathname.match(/^\/titles\/([a-z0-9-]+)\/?$/i);
    const episode = url.pathname.match(/^\/episode\/([a-z0-9-]+)\/([0-9]+)\/?$/i);
    const slug = (title?.[1] ?? episode?.[1])?.toLowerCase();
    if (!slug) return null;
    const mediaId = "anime3rb:" + slug;
    const number = episode ? Number(episode[2]) : null;
    return {
      mediaId,
      ...(number !== null && Number.isSafeInteger(number) && number > 0
        ? { playbackItemId: mediaId + ":episode:unknown:" + number }
        : {}),
    };
  },
  urlFromMediaId(mediaId) {
    const slug = mediaId.startsWith("anime3rb:") ? mediaId.slice("anime3rb:".length) : "";
    return slug.length <= 128 && ANIME3RB_SLUG.test(slug)
      ? "https://anime3rb.com/titles/" + slug.toLowerCase()
      : null;
  },
};

const cno: ProviderDefinition = {
  id: "cno",
  name: "CNo",
  anime: false,
  catalogTypes: ["movies", "series"],
  hosts: ["cno.to"],
  identityFromUrl(url) {
    const work = url.pathname.match(/^\/(movie|tv)\/([0-9]{1,12})\/?$/i);
    const episode = url.pathname.match(/^\/tv\/([0-9]{1,12})\/([0-9]{1,6})\/([0-9]{1,6})\/?$/i);
    const kind = (work?.[1] ?? (episode ? "tv" : null))?.toLowerCase();
    const id = work?.[2] ?? episode?.[1];
    if (!kind || !id) return null;
    const mediaId = `cno:${kind}:${id}`;
    const season = episode ? Number(episode[2]) : null;
    const number = episode ? Number(episode[3]) : null;
    return {
      mediaId,
      ...(season && number && Number.isSafeInteger(season) && Number.isSafeInteger(number)
        ? { playbackItemId: `${mediaId}:season:${season}:episode:${number}` }
        : {}),
    };
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^cno:(movie|tv):([0-9]{1,12})$/);
    return match ? `https://cno.to/${match[1]}/${match[2]}` : null;
  },
};

/** Root paths on TopCinema that are listings, not posts. */
const TOPCINEMA_RESERVED = new Set([
  "movies", "series", "recent", "genre", "category", "page", "wp-content", "wp-json", "feed", "search", "tag", "author",
]);

const topcinema: ProviderDefinition = {
  id: "topcinema",
  name: "TopCinema",
  anime: false,
  catalogTypes: ["movies", "series"],
  hosts: ["topcineema.com", "www.topcineema.com", "topcinema.guru", "www.topcinema.guru"],
  identityFromUrl(url) {
    const post = postSlug(url, TOPCINEMA_RESERVED);
    if (!post) return null;
    return { mediaId: post.series ? `topcinema:series:${post.slug}` : `topcinema:${post.slug}` };
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^topcinema:(?:(series):)?(.+)$/);
    if (!match || !WORDPRESS_SLUG.test(match[2])) return null;
    return match[1]
      ? `https://topcineema.com/series/${match[2]}/`
      : `https://topcineema.com/${match[2]}/`;
  },
};

export const PROVIDER_DEFINITIONS: readonly ProviderDefinition[] = [anime3rb, cno, topcinema];

export function providerDefinition(id: string | null | undefined): ProviderDefinition | undefined {
  return id ? PROVIDER_DEFINITIONS.find((definition) => definition.id === id) : undefined;
}

/** The provider whose page a plain HTTPS URL is, with the work it names. */
export function providerIdentityFromUrl(
  url: URL,
): (ProviderUrlIdentity & { providerId: string }) | null {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  for (const definition of PROVIDER_DEFINITIONS) {
    if (!definition.hosts.includes(host)) continue;
    const identity = definition.identityFromUrl(url);
    if (identity) return { providerId: definition.id, ...identity };
  }
  return null;
}

/** Every Browse `type` value some provider accepts. */
export const CATALOG_TYPES: ReadonlySet<string> = new Set(
  PROVIDER_DEFINITIONS.flatMap((definition) => definition.catalogTypes),
);
