import type { MediaKind } from "./providers";
import { CATALOG_TYPES, PROVIDER_DEFINITIONS, providerDefinition } from "./provider-definitions.ts";

const SITE_HOSTS = new Set(["anime3rb.com", "www.anime3rb.com"]);
const LOCAL_APP_HOSTS = new Set(["localhost", "127.0.0.1", "tauri.localhost"]);
const DEV_APP_HOSTS = new Set(["localhost", "127.0.0.1"]);
const APP_BASE_URL = "http://localhost";
const MAX_SLUG_LENGTH = 128;
const MAX_SEARCH_LENGTH = 200;
const MAX_BROWSE_PAGE = 10_000;
const MAX_EPISODE_NUMBER = 0xffff_ffff;
const SUPPORTED_CATALOG_TYPES = CATALOG_TYPES;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/i;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_MEDIA_ID_LENGTH = 2048;
const ACCOUNT_ID_PATTERN = /^[a-z0-9-]{1,64}$/i;
export type MusicRouteSource = "youtube" | "audius" | "animethemes" | "radio";
const MUSIC_SOURCES: ReadonlySet<string> = new Set(["youtube", "audius", "animethemes", "radio"]);
const REGISTERED_PROVIDER_IDS = new Set(PROVIDER_DEFINITIONS.map((definition) => definition.id));

export type AppRoute =
  | { kind: "home" }
  | { kind: "search"; query: string; provider?: string }
  | { kind: "browse"; page: number; genre?: string; catalogType?: string; sort?: string; ascending?: boolean | null }
  | { kind: "anime"; url: string; seasonNumber?: number }
  | { kind: "watch"; url: string; number: number; seasonNumber?: number }
  | { kind: "watch-media"; url: string; mediaId: string }
  | { kind: "provider-work"; providerId: string; mediaKind: MediaKind; mediaId: string; seasonNumber?: number }
  | { kind: "provider-episode"; providerId: string; mediaId: string; number: number; seasonNumber?: number }
  | { kind: "provider-not-found"; providerId: string; path: string }
  | { kind: "history" }
  | { kind: "music"; tab: "listen" | "search" | "library"; query?: string; source?: MusicRouteSource }
  | { kind: "watchlist" }
  | { kind: "downloads" }
  | { kind: "schedule" }
  | { kind: "favorites" }
  | { kind: "settings" }
  | { kind: "signin"; accountId?: string }
  | { kind: "signup" }
  | { kind: "profiles" }
  | { kind: "account" }
  | { kind: "not-found"; path: string };

function notFound(path: string): AppRoute {
  return { kind: "not-found", path: path.slice(0, 256) || "/" };
}

/** A provider sort key such as "rate" or "release_date". */
function isValidSortValue(value: string): boolean {
  return /^[a-z0-9_-]{1,40}$/.test(value);
}

/**
 * A Browse genre value: an Anime3rb slug, an Akwam category number or an
 * ArabSeed category path such as `netflix/netflix-movies` or a lower-case
 * percent-encoded Arabic slug.
 */
function isValidGenre(value: string): boolean {
  return value.length <= 256 &&
    /^[a-z0-9%](?:[a-z0-9%_/-]*[a-z0-9])?$/.test(value) &&
    !value.includes("//");
}

function isValidSlug(value: string): boolean {
  return value.length <= MAX_SLUG_LENGTH && SLUG_PATTERN.test(value);
}

function parsePositiveInteger(value: string, maximum: number): number | null {
  if (!POSITIVE_INTEGER_PATTERN.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function decodePathSegments(pathname: string): string[] | null {
  if (pathname === "/") return [];
  if (!pathname.startsWith("/")) return null;

  const encoded = pathname.slice(1).split("/");
  if (encoded.some((segment) => !segment)) return null;

  try {
    return encoded.map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

function hasOnlyQueryKeys(url: URL, allowed: readonly string[]): boolean {
  return [...url.searchParams.keys()].every((key) => allowed.includes(key));
}

function animeUrlFromSlug(slug: string): string {
  return "https://anime3rb.com/titles/" + slug.toLowerCase();
}

function mediaSlugFromId(mediaId: string): string | null {
  const prefix = "anime3rb:";
  if (!mediaId.startsWith(prefix)) return null;
  const slug = mediaId.slice(prefix.length);
  return isValidSlug(slug) ? slug.toLowerCase() : null;
}

function isValidProviderId(value: string): boolean {
  return value.length <= 64 && PROVIDER_ID_PATTERN.test(value);
}

function isValidMediaId(value: string): boolean {
  return value.length > 0 &&
    value.length <= MAX_MEDIA_ID_LENGTH &&
    !CONTROL_CHARACTER_PATTERN.test(value) &&
    !/[\\/]/.test(value);
}

/** Resolve a provider-scoped work ID to its canonical title URL. */
export function providerUrlFromMediaId(providerId: string, mediaId: string): string | null {
  return providerDefinition(providerId)?.urlFromMediaId(mediaId) ?? null;
}

function parseAppUrl(url: URL): AppRoute {
  if (url.hash) return notFound(url.pathname);

  const segments = decodePathSegments(url.pathname);
  if (!segments) return notFound(url.pathname);

  if (segments.length === 0 || (segments.length === 1 && segments[0] === "home")) {
    return url.search ? notFound(url.pathname) : { kind: "home" };
  }

  if (segments.length === 1 && segments[0] === "search") {
    if (!hasOnlyQueryKeys(url, ["q", "provider"])) return notFound(url.pathname);
    const values = url.searchParams.getAll("q");
    if (values.length !== 1) return notFound(url.pathname);
    const providerValues = url.searchParams.getAll("provider");
    if (providerValues.length > 1) return notFound(url.pathname);
    const provider = providerValues[0];
    if (provider !== undefined && !PROVIDER_ID_PATTERN.test(provider)) return notFound(url.pathname);

    const query = values[0].trim();
    if (
      !query ||
      query.length > MAX_SEARCH_LENGTH ||
      CONTROL_CHARACTER_PATTERN.test(query)
    ) {
      return notFound(url.pathname);
    }

    return provider ? { kind: "search", query, provider } : { kind: "search", query };
  }

  if (segments[0] === "music" && segments.length <= 2) {
    const tab = segments[1] ?? "listen";
    if (tab === "library" && segments.length === 2) {
      return url.search ? notFound(url.pathname) : { kind: "music", tab: "library" };
    }
    if (segments.length === 1) {
      return url.search ? notFound(url.pathname) : { kind: "music", tab: "listen" };
    }
    if (tab === "search") {
      if (!hasOnlyQueryKeys(url, ["q", "source"])) return notFound(url.pathname);
      const queries = url.searchParams.getAll("q");
      const sources = url.searchParams.getAll("source");
      if (queries.length > 1 || sources.length > 1) return notFound(url.pathname);
      const query = (queries[0] ?? "").trim();
      if (query.length > MAX_SEARCH_LENGTH || CONTROL_CHARACTER_PATTERN.test(query)) return notFound(url.pathname);
      const source = sources[0];
      if (source !== undefined && !MUSIC_SOURCES.has(source)) return notFound(url.pathname);
      return {
        kind: "music",
        tab: "search",
        ...(query ? { query } : {}),
        ...(source ? { source: source as MusicRouteSource } : {}),
      };
    }
    return notFound(url.pathname);
  }

  if (segments.length === 1 && segments[0] === "history") {
    return url.search ? notFound(url.pathname) : { kind: "history" };
  }

  if (segments.length === 1 && segments[0] === "watchlist") {
    return url.search ? notFound(url.pathname) : { kind: "watchlist" };
  }

  if (segments.length === 1 && segments[0] === "downloads") {
    return url.search ? notFound(url.pathname) : { kind: "downloads" };
  }

  if (segments.length === 1 && segments[0] === "schedule") {
    return url.search ? notFound(url.pathname) : { kind: "schedule" };
  }

  if (segments.length === 1 && segments[0] === "favorites") {
    return url.search ? notFound(url.pathname) : { kind: "favorites" };
  }

  if (segments.length === 1 && segments[0] === "settings") {
    return url.search ? notFound(url.pathname) : { kind: "settings" };
  }
 
  if (segments.length === 1 && segments[0] === "signin") {
    if (!hasOnlyQueryKeys(url, ["account"])) return notFound(url.pathname);
    const accountValues = url.searchParams.getAll("account");
    if (accountValues.length > 1) return notFound(url.pathname);
    if (accountValues.length === 1 && !ACCOUNT_ID_PATTERN.test(accountValues[0])) {
      return notFound(url.pathname);
    }
    return accountValues.length
      ? { kind: "signin", accountId: accountValues[0] }
      : { kind: "signin" };
  }

  if (segments.length === 1 && ["signup", "profiles", "account"].includes(segments[0])) {
    if (url.search) return notFound(url.pathname);
    return { kind: segments[0] as "signup" | "profiles" | "account" };
  }

  if (segments.length === 1 && segments[0] === "browse") {
    if (!hasOnlyQueryKeys(url, ["page", "genre", "type", "sort", "ascending"])) return notFound(url.pathname);
    const pageValues = url.searchParams.getAll("page");
    const genreValues = url.searchParams.getAll("genre");
    const typeValues = url.searchParams.getAll("type");
    const sortValues = url.searchParams.getAll("sort");
    const ascendingValues = url.searchParams.getAll("ascending");
    if (pageValues.length > 1 || genreValues.length > 1 || typeValues.length > 1 || sortValues.length > 1 || ascendingValues.length > 1) {
      return notFound(url.pathname);
    }

    const page = pageValues.length === 0 ? 1 : parsePositiveInteger(pageValues[0], MAX_BROWSE_PAGE);
    const genre = genreValues[0]?.toLowerCase();
    const catalogType = typeValues[0];
    const sort = sortValues[0];
    const ascendingValue = ascendingValues[0];
    const ascending = ascendingValue === undefined
      ? undefined
      : ascendingValue === "true" ? true
      : ascendingValue === "false" ? false
      : ascendingValue === "default" ? null
      : "invalid";
    if (
      page === null ||
      ascending === "invalid" ||
      (sort !== undefined && !isValidSortValue(sort)) ||
      (genre !== undefined && !isValidGenre(genre)) ||
      (catalogType !== undefined && !SUPPORTED_CATALOG_TYPES.has(catalogType)) ||
      (genre !== undefined && catalogType !== undefined)
    ) {
      return notFound(url.pathname);
    }
    return {
      kind: "browse",
      page,
      ...(genre ? { genre } : {}),
      ...(catalogType ? { catalogType } : {}),
      ...(sort ? { sort } : {}),
      ...(ascendingValues.length ? { ascending: ascending as boolean | null } : {}),
    };
  }

  if (
    segments.length === 3 &&
    segments[0] === "watch" &&
    isValidSlug(segments[1])
  ) {
    if (!hasOnlyQueryKeys(url, ["season"])) return notFound(url.pathname);
    const number = parsePositiveInteger(segments[2], MAX_EPISODE_NUMBER);
    const seasonValues = url.searchParams.getAll("season");
    if (number === null || seasonValues.length > 1) return notFound(url.pathname);
    let seasonNumber: number | undefined;
    if (seasonValues.length) {
      const parsedSeasonNumber = parsePositiveInteger(seasonValues[0], MAX_EPISODE_NUMBER);
      if (parsedSeasonNumber === null) return notFound(url.pathname);
      seasonNumber = parsedSeasonNumber;
    }
    return {
      kind: "watch",
      url: animeUrlFromSlug(segments[1]),
      number,
      ...(seasonNumber !== undefined ? { seasonNumber } : {}),
    };
  }

  // Provider URLs carry provider-scoped work IDs. Legacy /anime, /watch and
  // /movie paths remain accepted below for saved links and existing installs.
  if (segments[0] === "provider") {
    const providerId = segments[1]?.toLowerCase();
    if (!providerId || !isValidProviderId(providerId)) return notFound(url.pathname);

    if (
      segments.length === 4 &&
      ["anime", "movie", "series"].includes(segments[2]) &&
      hasOnlyQueryKeys(url, ["season"]) &&
      isValidMediaId(segments[3])
    ) {
      if (!REGISTERED_PROVIDER_IDS.has(providerId)) {
        return { kind: "provider-not-found", providerId, path: url.pathname };
      }
      if (!providerUrlFromMediaId(providerId, segments[3])) return notFound(url.pathname);
      const seasonValues = url.searchParams.getAll("season");
      const seasonNumber = seasonValues.length === 1
        ? parsePositiveInteger(seasonValues[0], MAX_EPISODE_NUMBER)
        : undefined;
      if (seasonValues.length > 1 || (seasonValues.length === 1 && (seasonNumber === null || segments[2] === "movie"))) {
        return notFound(url.pathname);
      }
      return {
        kind: "provider-work",
        providerId,
        mediaKind: segments[2] as MediaKind,
        mediaId: segments[3],
        ...(typeof seasonNumber === "number" ? { seasonNumber } : {}),
      };
    }

    if (
      segments.length === 5 &&
      segments[2] === "episode" &&
      isValidMediaId(segments[3]) &&
      hasOnlyQueryKeys(url, ["season"])
    ) {
      const number = parsePositiveInteger(segments[4], MAX_EPISODE_NUMBER);
      const seasonValues = url.searchParams.getAll("season");
      if (number === null || seasonValues.length > 1) return notFound(url.pathname);

      let seasonNumber: number | undefined;
      if (seasonValues.length) {
        const parsedSeason = parsePositiveInteger(seasonValues[0], MAX_EPISODE_NUMBER);
        if (parsedSeason === null) return notFound(url.pathname);
        seasonNumber = parsedSeason;
      }

      if (!REGISTERED_PROVIDER_IDS.has(providerId)) {
        return {
          kind: "provider-not-found",
          providerId,
          path: url.pathname + url.search,
        };
      }
      if (!providerUrlFromMediaId(providerId, segments[3])) return notFound(url.pathname);
      return {
        kind: "provider-episode",
        providerId,
        mediaId: segments[3],
        number,
        ...(seasonNumber !== undefined ? { seasonNumber } : {}),
      };
    }

    return notFound(url.pathname);
  }

  if (segments.length === 2 && segments[0] === "anime" && isValidSlug(segments[1]) && hasOnlyQueryKeys(url, ["season"])) {
    const seasonValues = url.searchParams.getAll("season");
    const seasonNumber = seasonValues.length === 1
      ? parsePositiveInteger(seasonValues[0], MAX_EPISODE_NUMBER)
      : undefined;
    if (seasonValues.length > 1 || (seasonValues.length === 1 && seasonNumber === null)) return notFound(url.pathname);
    return {
      kind: "anime",
      url: animeUrlFromSlug(segments[1]),
      ...(typeof seasonNumber === "number" ? { seasonNumber } : {}),
    };
  }

  if (url.search) return notFound(url.pathname);

  if (
    segments.length === 3 &&
    segments[0] === "movie" &&
    segments[2] === "watch" &&
    isValidSlug(segments[1])
  ) {
    const slug = segments[1].toLowerCase();
    return {
      kind: "watch-media",
      url: animeUrlFromSlug(slug),
      mediaId: `anime3rb:${slug}`,
    };
  }

  return notFound(url.pathname);
}

function parseAnimeSiteUrl(url: URL): AppRoute {
  if (url.search || url.hash || url.username || url.password || url.port) {
    return notFound(url.pathname);
  }

  const segments = decodePathSegments(url.pathname);
  if (!segments) return notFound(url.pathname);

  if (segments.length === 2 && segments[0] === "titles" && isValidSlug(segments[1])) {
    return { kind: "anime", url: animeUrlFromSlug(segments[1]) };
  }

  if (segments.length === 3 && segments[0] === "episode" && isValidSlug(segments[1])) {
    const number = parsePositiveInteger(segments[2], MAX_EPISODE_NUMBER);
    return number === null
      ? notFound(url.pathname)
      : { kind: "watch", url: animeUrlFromSlug(segments[1]), number };
  }

  return notFound(url.pathname);
}

function isLocalAppUrl(url: URL): boolean {
  if (url.protocol === "tauri:" || url.protocol === "app:") {
    return !url.port && ["localhost", "tauri.localhost"].includes(url.hostname);
  }

  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    LOCAL_APP_HOSTS.has(url.hostname) &&
    (!url.port || DEV_APP_HOSTS.has(url.hostname))
  );
}

/**
 * Parse in-app routes, canonical Anime3rb page URLs, and the registered
 * kurogane:// custom scheme. Custom URIs use kurogane://anime/<slug>,
 * kurogane://watch/<slug>/<episode>, kurogane://movie/<slug>/watch,
 * kurogane://search?q=..., or kurogane://browse?page=.... Links with the app's
 * first name, anime3rb://, still work.
 */
export function parseRoute(input: string | URL): AppRoute {
  let url: URL;
  try {
    url = input instanceof URL ? input : new URL(input, APP_BASE_URL);
  } catch {
    return notFound("/");
  }

  if (url.username || url.password || url.hash) {
    return notFound(url.pathname);
  }

  if (url.protocol === "kurogane:" || url.protocol === "anime3rb:") {
    if (url.port) return notFound(url.pathname);
    const customPath = url.hostname
      ? "/" + url.hostname + (url.pathname === "/" ? "" : url.pathname)
      : url.pathname;
    try {
      return parseAppUrl(new URL(customPath + url.search, APP_BASE_URL));
    } catch {
      return notFound(url.pathname);
    }
  }

  if (url.protocol === "https:" && SITE_HOSTS.has(url.hostname)) {
    return parseAnimeSiteUrl(url);
  }

  if (!isLocalAppUrl(url)) return notFound(url.pathname);
  return parseAppUrl(url);
}

/** Convert a valid route to its stable, refresh-safe in-app URL. */
export function serializeRoute(route: AppRoute): string | null {
  switch (route.kind) {
    case "home":
      return "/";
    case "search": {
      const query = route.query.trim();
      if (
        !query ||
        query.length > MAX_SEARCH_LENGTH ||
        CONTROL_CHARACTER_PATTERN.test(query)
      ) {
        return null;
      }
      const params = new URLSearchParams({ q: query });
      if (route.provider) {
        if (!PROVIDER_ID_PATTERN.test(route.provider)) return null;
        params.set("provider", route.provider);
      }
      return "/search?" + params.toString();
    }
    case "music": {
      if (route.tab === "listen") return "/music";
      if (route.tab === "library") return "/music/library";
      const query = route.query?.trim() ?? "";
      if (query.length > MAX_SEARCH_LENGTH || CONTROL_CHARACTER_PATTERN.test(query)) return null;
      if (route.source && !MUSIC_SOURCES.has(route.source)) return null;
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (route.source) params.set("source", route.source);
      const search = params.toString();
      return "/music/search" + (search ? "?" + search : "");
    }
    case "history":
      return "/history";
    case "watchlist":
      return "/watchlist";
    case "downloads":
      return "/downloads";
    case "schedule":
      return "/schedule";
    case "favorites":
      return "/favorites";
    case "settings":
      return "/settings";
    case "signin":
      return route.accountId
        ? "/signin?account=" + encodeURIComponent(route.accountId)
        : "/signin";
    case "signup":
      return "/signup";
    case "profiles":
      return "/profiles";
    case "account":
      return "/account";
    case "browse": {
      if (
        !Number.isSafeInteger(route.page) ||
        route.page < 1 ||
        route.page > MAX_BROWSE_PAGE ||
        (route.genre !== undefined && !isValidGenre(route.genre)) ||
        (route.catalogType !== undefined && !SUPPORTED_CATALOG_TYPES.has(route.catalogType)) ||
        (route.genre !== undefined && route.catalogType !== undefined) ||
        (route.sort !== undefined && !isValidSortValue(route.sort))
      ) {
        return null;
      }
      const params = new URLSearchParams();
      if (route.page > 1) params.set("page", String(route.page));
      if (route.genre) params.set("genre", route.genre);
      if (route.catalogType) params.set("type", route.catalogType);
      if (route.sort) params.set("sort", route.sort);
      if (route.ascending !== undefined) params.set("ascending", route.ascending === null ? "default" : String(route.ascending));
      const query = params.toString();
      return query ? "/browse?" + query : "/browse";
    }
    case "anime": {
      const slug = animeSlugFromUrl(route.url);
      if (!slug) return null;
      if (route.seasonNumber !== undefined &&
          (!Number.isSafeInteger(route.seasonNumber) || route.seasonNumber < 1 || route.seasonNumber > MAX_EPISODE_NUMBER)) return null;
      return "/anime/" + slug + (route.seasonNumber === undefined ? "" : "?season=" + route.seasonNumber);
    }
    case "watch-media": {
      const slug = mediaSlugFromId(route.mediaId);
      return slug && animeSlugFromUrl(route.url) === slug
        ? "/movie/" + slug + "/watch"
        : null;
    }
    case "watch": {
      const slug = animeSlugFromUrl(route.url);
      if (
        !slug ||
        !Number.isSafeInteger(route.number) ||
        route.number < 1 ||
        route.number > MAX_EPISODE_NUMBER
      ) {
        return null;
      }
      if (
        route.seasonNumber !== undefined &&
        (!Number.isSafeInteger(route.seasonNumber) ||
          route.seasonNumber < 1 ||
          route.seasonNumber > MAX_EPISODE_NUMBER)
      ) {
        return null;
      }
      const path = "/watch/" + slug + "/" + route.number;
      return route.seasonNumber === undefined
        ? path
        : path + "?season=" + route.seasonNumber;
    }
    case "provider-work": {
      if (
        !isValidProviderId(route.providerId) ||
        !isValidMediaId(route.mediaId) ||
        !["anime", "movie", "series"].includes(route.mediaKind)
      ) {
        return null;
      }
      if (route.seasonNumber !== undefined &&
          (route.mediaKind === "movie" || !Number.isSafeInteger(route.seasonNumber) || route.seasonNumber < 1 || route.seasonNumber > MAX_EPISODE_NUMBER)) return null;
      const path = "/provider/" + route.providerId.toLowerCase() + "/" +
        route.mediaKind + "/" + encodeURIComponent(route.mediaId);
      return route.seasonNumber === undefined ? path : path + "?season=" + route.seasonNumber;
    }
    case "provider-episode": {
      if (
        !isValidProviderId(route.providerId) ||
        !isValidMediaId(route.mediaId) ||
        !Number.isSafeInteger(route.number) ||
        route.number < 1 ||
        route.number > MAX_EPISODE_NUMBER ||
        (route.seasonNumber !== undefined &&
          (!Number.isSafeInteger(route.seasonNumber) ||
            route.seasonNumber < 1 ||
            route.seasonNumber > MAX_EPISODE_NUMBER))
      ) {
        return null;
      }
      const path = "/provider/" + route.providerId.toLowerCase() +
        "/episode/" + encodeURIComponent(route.mediaId) + "/" + route.number;
      return route.seasonNumber === undefined ? path : path + "?season=" + route.seasonNumber;
    }
    case "provider-not-found":
      return route.path.startsWith("/provider/") &&
        route.path.length <= 4096 &&
        !CONTROL_CHARACTER_PATTERN.test(route.path)
        ? route.path
        : null;
    case "not-found":
      return null;
  }
}

/** Extract an anime slug only from the canonical, trusted Anime3rb title URL shape. */
export function animeSlugFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !SITE_HOSTS.has(url.hostname) ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    ) {
      return null;
    }

    const segments = decodePathSegments(url.pathname);
    if (
      !segments ||
      segments.length !== 2 ||
      segments[0] !== "titles" ||
      !isValidSlug(segments[1])
    ) {
      return null;
    }

    return segments[1].toLowerCase();
  } catch {
    return null;
  }
}
