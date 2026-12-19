/**
 * One entry per provider the app can open. URL recognition, saved-item
 * identity and title links all come from this list, so adding a provider is
 * one entry here plus its Rust module and line in `OPTIONAL_PROVIDERS`
 * (src-tauri/src/providers.rs).
 *
 * This module has no runtime imports so node scripts can load it on its own.
 * Each `identityFromUrl` mirrors the provider's Rust `work_id`. The Rust test
 * `frontend_definitions_match_the_registry` checks that this list names the
 * registry's providers, in its order, with the same names and anime flag, so
 * keep each definition's `id`, `name` and `anime` as its first three fields.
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
  /** Other and earlier hosts of a site that moved. Links on them become links to `hosts[0]`. */
  aliasHosts?: readonly string[];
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
  const series = path.match(/^series\/([^/]+)$/);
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
  "watch", "list",
]);

const topcinema: ProviderDefinition = {
  id: "topcinema",
  name: "TopCinema",
  anime: false,
  catalogTypes: ["movies", "series"],
  hosts: ["topcineema.co"],
  // Mirrors `ALIAS_HOSTS` in src-tauri/src/providers/topcinema.rs.
  aliasHosts: [
    "www.topcineema.co", "topcineema.net", "www.topcineema.net", "topcineema.com", "www.topcineema.com",
    "topcinema.guru", "www.topcinema.guru",
  ],
  identityFromUrl(url) {
    const post = postSlug(url, TOPCINEMA_RESERVED);
    if (!post) return null;
    return { mediaId: post.series ? `topcinema:series:${post.slug}` : `topcinema:${post.slug}` };
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^topcinema:(?:(series):)?(.+)$/);
    if (!match || !WORDPRESS_SLUG.test(match[2])) return null;
    return match[1]
      ? `https://topcineema.co/series/${match[2]}/`
      : `https://topcineema.co/${match[2]}/`;
  },
};

const akwam: ProviderDefinition = {
  id: "akwam",
  name: "Akwam",
  anime: false,
  catalogTypes: ["movies", "series"],
  hosts: ["akwam.ss", "www.akwam.ss", "old.akwam.ss"],
  // Mirrors `parse_page` in src-tauri/src/providers/akwam.rs. Movie and
  // series pages accept one optional slug; episode and watch pages accept two.
  // A watch page names its episode's id in segment three, not its watch id.
  identityFromUrl(url) {
    const title = url.pathname.match(/^\/(movie|series)\/([1-9][0-9]{0,11})(?:\/[^/]+)?\/?$/);
    if (title) return { mediaId: `akwam:${title[1]}:${title[2]}` };
    const episode = url.pathname.match(/^\/episode\/([1-9][0-9]{0,11})(?:\/[^/]+){0,2}\/?$/);
    if (episode) return { mediaId: `akwam:episode:${episode[1]}` };
    const watch = url.pathname.match(/^\/watch\/[1-9][0-9]{0,11}\/([1-9][0-9]{0,11})(?:\/[^/]+){0,2}\/?$/);
    if (watch) return { mediaId: `akwam:episode:${watch[1]}` };
    return null;
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^akwam:(movie|series|episode):([1-9][0-9]{0,11})$/);
    return match
      ? `https://akwam.ss/${match[1] === "episode" ? "episode" : match[1]}/${match[2]}`
      : null;
  },
};

/** Root paths on ArabSeed that are listings or site pages, not posts. */
const ARABSEED_RESERVED = new Set([
  "main", "movies", "series", "recently", "trend", "orders", "myseed", "find", "search",
  "category", "genre", "release-year", "quality", "country", "selary", "page", "watch",
  "download", "feed", "tag", "author", "actor", "actors", "wp-content", "wp-admin",
  "wp-json", "videojs",
]);

/** ArabSeed ids use lower-case percent escapes, whatever case a link used. */
function lowerEscapes(value: string): string {
  return value.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toLowerCase());
}

const arabseed: ProviderDefinition = {
  id: "arabseed",
  name: "ArabSeed",
  anime: false,
  catalogTypes: ["movies", "series"],
  hosts: ["myseed.tv"],
  // Mirrors ALIAS_HOSTS in src-tauri/src/providers/arabseed.rs.
  aliasHosts: [
    "www.myseed.tv", "myseed.sbs", "www.myseed.sbs", "arabseed.ink",
    "www.arabseed.ink", "asd.homes", "www.asd.homes",
  ],
  // Mirrors `work_url`/`work_id` in src-tauri/src/providers/arabseed.rs:
  // `/<slug>/` is a movie or episode, `/selary/<slug>/` a series.
  identityFromUrl(url) {
    if (url.search) return null;
    const path = lowerEscapes(url.pathname).replace(/^\/+|\/+$/g, "");
    const series = path.match(/^selary\/([^/]+)$/);
    const slug = series ? series[1] : path;
    if (!WORDPRESS_SLUG.test(slug) || slug.includes(".")) return null;
    if (!series && ARABSEED_RESERVED.has(slug)) return null;
    return { mediaId: series ? `arabseed:series:${slug}` : `arabseed:${slug}` };
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^arabseed:(?:(series):)?([^:/]+)$/);
    if (!match || !WORDPRESS_SLUG.test(match[2]) || match[2].includes(".")) return null;
    return match[1] ? `https://myseed.tv/selary/${match[2]}/` : `https://myseed.tv/${match[2]}/`;
  },
};

// The letters `serie_name` accepts in src-tauri/src/providers/wyn.rs; most
// series are named in Arabic.
const WYN_SERIES_NAME = /^[A-Za-z0-9_\-\u00C0-\u024F\u0600-\u06FF\u0750-\u077F]{1,160}$/;

const wyn: ProviderDefinition = {
  id: "wyn",
  name: "Ahwak TV",
  anime: false,
  catalogTypes: ["latest", "top", "series"],
  hosts: ["wyn.ahwaktv.net"],
  // Mirrors `page`/`work_id` in src-tauri/src/providers/wyn.rs: a watch page is
  // its own video work; a series page keeps the `?name=` and `?id=` forms apart.
  identityFromUrl(url) {
    const params = [...url.searchParams];
    if (params.length !== 1) return null;
    const [key, value] = params[0];
    if (url.pathname === "/watch.php" && key === "vid") {
      return /^[A-Za-z0-9]{4,40}$/.test(value)
        ? { mediaId: `wyn:video:${value}` }
        : null;
    }
    if (url.pathname !== "/view-serie.php") return null;
    if (key === "name") {
      return WYN_SERIES_NAME.test(value)
        ? { mediaId: `wyn:series:${encodeURIComponent(value)}` }
        : null;
    }
    if (key === "id" && /^[0-9]{1,10}$/.test(value)) {
      return { mediaId: `wyn:series:id-${value}` };
    }
    return null;
  },
  urlFromMediaId(mediaId) {
    const video = mediaId.match(/^wyn:video:([A-Za-z0-9]{4,40})$/);
    if (video) return `https://wyn.ahwaktv.net/watch.php?vid=${video[1]}`;
    const id = mediaId.match(/^wyn:series:id-([0-9]{1,10})$/);
    if (id) return `https://wyn.ahwaktv.net/view-serie.php?id=${id[1]}`;
    const encoded = mediaId.match(/^wyn:series:([A-Za-z0-9_%-]+)$/);
    if (!encoded) return null;
    try {
      const name = decodeURIComponent(encoded[1]);
      return WYN_SERIES_NAME.test(name)
        ? `https://wyn.ahwaktv.net/view-serie.php?name=${encodeURIComponent(name)}`
        : null;
    } catch {
      return null;
    }
  },
};

// The slugs `slug` accepts in src-tauri/src/providers/qesset.rs.
const QESSET_SLUG = /^[a-z0-9_%-]{1,512}$/;
const QESSET_PATHS: Readonly<Record<string, string>> = { series: "yeni-show", episode: "clarus", movie: "movies" };

const qesset: ProviderDefinition = {
  id: "qesset",
  name: "Qissat Eshq",
  anime: false,
  catalogTypes: ["latest", "series", "complete", "movies"],
  hosts: ["qesset.net"],
  // Mirrors `ALIAS_HOSTS` in src-tauri/src/providers/qesset.rs.
  aliasHosts: ["qeseh.net"],
  // Mirrors `page` in src-tauri/src/providers/qesset.rs. An episode URL names
  // only the episode; Rust finds its series when it is opened.
  identityFromUrl(url) {
    const [path, slug = "", ...rest] = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
    const kind = Object.keys(QESSET_PATHS).find((name) => QESSET_PATHS[name] === path);
    const name = slug.toLowerCase();
    if (!kind || rest.length || url.search || !QESSET_SLUG.test(name)) return null;
    return { mediaId: `qesset:${kind}:${name}` };
  },
  urlFromMediaId(mediaId) {
    const match = mediaId.match(/^qesset:(series|movie|episode):([^:/]+)$/);
    return match && QESSET_SLUG.test(match[2])
      ? `https://qesset.net/${QESSET_PATHS[match[1]]}/${match[2]}/`
      : null;
  },
};

const YOUTUBE_PLAYLIST = /^[A-Za-z0-9_-]{10,64}$/;

const youtube: ProviderDefinition = {
  id: "youtube",
  name: "YouTube",
  anime: false,
  catalogTypes: ["series"],
  hosts: ["www.youtube.com"],
  // Mirrors `parse_url` in src-tauri/src/providers/youtube.rs, which also
  // checks that the playlist is one of its series.
  identityFromUrl(url) {
    const params = [...url.searchParams.keys()];
    const list = url.searchParams.get("list") ?? "";
    if (!YOUTUBE_PLAYLIST.test(list)) return null;
    const mediaId = `youtube:${list}`;
    if (url.pathname === "/playlist" && params.length === 1) return { mediaId };
    const video = url.searchParams.get("v") ?? "";
    if (url.pathname !== "/watch" || params.length !== 2 || !/^[A-Za-z0-9_-]{11}$/.test(video)) return null;
    return { mediaId, playbackItemId: `${mediaId}:${video}` };
  },
  urlFromMediaId(mediaId) {
    const list = mediaId.startsWith("youtube:") ? mediaId.slice("youtube:".length) : "";
    return YOUTUBE_PLAYLIST.test(list) ? `https://www.youtube.com/playlist?list=${list}` : null;
  },
};

export const PROVIDER_DEFINITIONS: readonly ProviderDefinition[] = [
  anime3rb, cno, topcinema, akwam, arabseed, wyn, qesset, youtube,
];

let registeredProviderIds: ReadonlySet<string> | null = null;

/** The backend registry is authoritative when it has been loaded in this run. */
export function setRegisteredProviderIds(ids: readonly string[] | null): void {
  registeredProviderIds = ids === null ? null : new Set(ids);
}

export function isProviderRegistered(id: string): boolean {
  return registeredProviderIds === null
    ? PROVIDER_DEFINITIONS.some((definition) => definition.id === id)
    : registeredProviderIds.has(id);
}

export function providerDefinition(id: string | null | undefined): ProviderDefinition | undefined {
  if (!id || (registeredProviderIds !== null && !registeredProviderIds.has(id))) return undefined;
  return PROVIDER_DEFINITIONS.find((definition) => definition.id === id);
}

/**
 * A provider's name for display: the registry's (the backend's) when given,
 * then this build's definition, then the bare id for a provider this build
 * does not know.
 */
export function providerDisplayName(
  id: string,
  registered: readonly { id: string; name: string }[] = [],
): string {
  return registered.find((entry) => entry.id === id)?.name ?? providerDefinition(id)?.name ?? id;
}

const CURRENT_HOSTS: ReadonlyMap<string, string> = new Map(
  PROVIDER_DEFINITIONS.flatMap(({ hosts, aliasHosts = [] }) => aliasHosts.map((alias) => [alias, hosts[0]] as const)),
);

/**
 * A page or poster link with its site's current host, or the value unchanged.
 * Saved items keep the host their site had that day, while providers return
 * the current one, so links are compared and stored in this form.
 */
export function currentProviderUrl(value: string): string {
  const host = value.match(/^https:\/\/([^/?#]+)/i)?.[1];
  const current = host && CURRENT_HOSTS.get(host.toLowerCase());
  return current ? "https://" + current + value.slice("https://".length + host.length) : value;
}

/** The provider whose page a plain HTTPS URL is, with the work it names. */
export function providerIdentityFromUrl(
  url: URL,
): (ProviderUrlIdentity & { providerId: string }) | null {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const hostname = url.hostname.toLowerCase();
  const host = CURRENT_HOSTS.get(hostname) ?? hostname;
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
