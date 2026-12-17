//! TopCinema (topcineema.co, formerly topcineema.com and topcinema.guru) provider adapter.
//!
//! TopCinema is a server-rendered WordPress site (theme `movies2023`) with
//! Arabic movie and series pages. The site map, as of December 2026:
//!
//! - listings: `/movies/`, `/series/`, `/genre/<slug>/`, each paged with
//!   `page/N/`; search is `/?s=QUERY`. Every listing renders
//!   `ul.Posts--List > div.Small--Box > a.recent--block`.
//! - movies and episodes are root-level posts; series and their seasons live
//!   under `/series/<slug>/`. A series page lists its seasons in
//!   `section.allseasonss`, and each season page lists its episodes in
//!   `section.allepcont`.
//! - playback is on `<post>/watch/`: `li.server--item[data-id][data-server]`
//!   entries, of which only the active one has its iframe in the page. The
//!   theme fetches the others with a POST to `Ajaxat/Single/Server.php`.
//!
//! Playback is iframe-only: every server is a third-party embed, and the site
//! never exposes a direct MP4/HLS URL. Host checks are left to the
//! embedded-player allowlist from #189.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_TOPCINEMA_PROVIDER=0` hides
//! it. A missing container is treated as a layout change and returned as an
//! error instead of an empty result.

use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer,
    ProviderAdapter, ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::{Anime, Card, Episode, EpisodeData, Home, Rail, Season};
use dom_query::{Document, Selection};
use std::collections::BTreeMap;
use tauri::AppHandle;

pub const TOPCINEMA_PROVIDER_ID: &str = "topcinema";
const HOST: &str = "topcineema.co";
const BASE: &str = "https://topcineema.co";
/// The theme's AJAX handler that returns one server's iframe for a post.
const SERVER_ENDPOINT: &str =
    "https://topcineema.co/wp-content/themes/movies2023/Ajaxat/Single/Server.php";
/// The site's pages and posters, through the shared website plumbing.
pub(crate) const SITE: crate::providers::site::Site = crate::providers::site::Site {
    id: TOPCINEMA_PROVIDER_ID,
    name: "TopCinema",
    hosts: &[HOST],
    image_hosts: &[HOST],
    max_page_bytes: 4 * 1024 * 1024,
};

/// Posters live under the site's own uploads folder. Saved items may still
/// name a poster on an earlier host.
pub(crate) fn is_image_host(host: &str) -> bool {
    SITE.owns_image_host(host) || ALIAS_HOSTS.contains(&host)
}

/// Posters were not loading at all: the image command had no TopCinema route,
/// so every poster fell back to the placeholder.
async fn fetch_image(url: &str) -> Result<super::ImageData, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "Unsupported TopCinema image URL".to_owned())?;
    if !parsed.path().starts_with("/wp-content/") {
        return Err("Unsupported TopCinema image URL".to_owned());
    }
    let current = site_url(url).ok_or_else(|| "Unsupported TopCinema image URL".to_owned())?;
    SITE.image(current.as_str()).await
}

/// A series page can list many seasons; each one is a page request.
const MAX_SEASONS: usize = 40;
/// Season pages and server lookups run this many requests at a time.
const PARALLEL_REQUESTS: usize = 4;
fn layout_changed(flow: &'static str, expected: &'static str) -> String {
    SITE.layout_changed(flow, expected)
}

/// TopCinema is on unless its flag is set to a false value.
pub fn provider_enabled() -> bool {
    crate::providers::provider_flag_enabled(ENABLE_FLAG)
}

pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_TOPCINEMA_PROVIDER";

fn decode(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_owned())
}

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The site moves often: topcinema.guru, then topcineema.com, and on
/// 2026-12-17 topcineema.net and topcineema.co within hours. Every old host
/// redirects each path to the same path on the next one, and favourites,
/// history and downloads still hold the old links, so those move to the
/// current host. `topcinema` in src/lib/provider-definitions.ts has the same
/// list.
const ALIAS_HOSTS: [&str; 7] = [
    "www.topcineema.co",
    "topcineema.net",
    "www.topcineema.net",
    "topcineema.com",
    "www.topcineema.com",
    "topcinema.guru",
    "www.topcinema.guru",
];

fn site_url(value: &str) -> Option<reqwest::Url> {
    let mut parsed = reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&format!("{BASE}{value}")))
        .ok()?;
    if parsed
        .host_str()
        .is_some_and(|host| ALIAS_HOSTS.contains(&host))
    {
        parsed.set_host(Some(HOST)).ok()?;
    }
    if parsed.scheme() != "https"
        || parsed.host_str() != Some(HOST)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port_or_known_default() != Some(443)
        || parsed.fragment().is_some()
    {
        return None;
    }
    Some(parsed)
}

/// Root-level paths that are listings or site pages, never posts.
const RESERVED_ROOT_SLUGS: [&str; 8] = [
    "movies", "series", "recent", "search", "page", "genre", "watch", "list",
];

/// Taxonomy and asset prefixes. Matched case-insensitively because the theme
/// links its quality archive as `/Quality/`.
const NON_POST_PREFIXES: [&str; 15] = [
    "/wp-content",
    "/wp-json",
    "/wp-admin",
    "/category/",
    "/feed/",
    "/search/",
    "/quality/",
    "/language/",
    "/tag/",
    "/author/",
    "/genre/",
    "/release-year/",
    "/nation/",
    "/actor/",
    "/page/",
];

/// Accept only canonical TopCinema post URLs: a root-level movie or episode
/// slug, or `/series/<slug>/` for a series or one of its seasons. Category,
/// taxonomy, asset, feed, search, watch and download URLs are navigation, not
/// works.
fn work_url(value: &str) -> Option<reqwest::Url> {
    let parsed = site_url(value)?;
    if parsed.query().is_some() {
        return None;
    }
    let path = parsed.path();
    let lowered = path.to_ascii_lowercase();
    if path == "/"
        || NON_POST_PREFIXES
            .iter()
            .any(|prefix| lowered.starts_with(prefix))
    {
        return None;
    }

    let trimmed = path.trim_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    if let Some(slug) = trimmed.strip_prefix("series/") {
        return (!slug.is_empty() && !slug.contains('/')).then_some(parsed);
    }
    if RESERVED_ROOT_SLUGS.contains(&trimmed) {
        return None;
    }
    (!trimmed.contains('/')).then_some(parsed)
}

fn work_id(url: &reqwest::Url) -> String {
    let path = url.path().trim_matches('/');
    match path.strip_prefix("series/") {
        Some(slug) => format!("{TOPCINEMA_PROVIDER_ID}:series:{slug}"),
        None => format!("{TOPCINEMA_PROVIDER_ID}:{path}"),
    }
}

/// `<post>/watch/`, the page that holds the server list.
fn watch_url(post: &reqwest::Url) -> reqwest::Url {
    let mut url = post.clone();
    url.set_path(&format!("{}/watch/", post.path().trim_end_matches('/')));
    url
}

fn absolute_site_url(value: &str) -> Option<String> {
    site_url(value).map(|url| url.to_string())
}

fn text_of(node: &Selection<'_>) -> String {
    clean_text(&node.text().to_string())
}

/// The first non-empty text among `selectors`, tried in order. One combined
/// selector would return the first match in document order, which on this
/// theme is an empty schema.org `h1`.
fn first_text(document: &Document, selectors: &[&str]) -> Option<String> {
    selectors.iter().find_map(|selector| {
        document
            .select(selector)
            .iter()
            .map(|node| text_of(&node))
            .find(|text| !text.is_empty())
    })
}

fn first_attr(document: &Document, selector: &str, attribute: &str) -> Option<String> {
    document.select(selector).iter().find_map(|node| {
        node.attr(attribute)
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    })
}

/// The lazy-loaded poster of a card. `src` holds the theme's placeholder
/// (`cover.jpg`) until the script swaps in `data-src`.
fn lazy_image(node: &Selection<'_>) -> String {
    node.select("img[data-src]")
        .iter()
        .find_map(|img| img.attr("data-src").map(|value| value.to_string()))
        .or_else(|| {
            node.select("img[src]")
                .iter()
                .find_map(|img| img.attr("src").map(|value| value.to_string()))
                .filter(|src| !src.ends_with("/cover.jpg"))
        })
        .and_then(|value| absolute_site_url(value.trim()))
        .unwrap_or_default()
}

fn poster(document: &Document) -> String {
    [
        ("meta[itemprop='image']", "content"),
        ("meta[property='og:image']", "content"),
        (".MainSingle .image img", "src"),
    ]
    .iter()
    .find_map(|(selector, attribute)| {
        first_attr(document, selector, attribute).and_then(|value| absolute_site_url(&value))
    })
    .unwrap_or_default()
}

fn genres(document: &Document) -> Vec<String> {
    let mut values = Vec::new();
    for link in document.select(".RightTaxContent a[href]").iter() {
        let Some(href) = link.attr("href") else {
            continue;
        };
        if !href.contains("/genre/") {
            continue;
        }
        let label = text_of(&link);
        if !label.is_empty() && !values.contains(&label) {
            values.push(label);
        }
    }
    values
}

fn has_series_section(document: &Document) -> bool {
    // Match the season/episode blocks themselves. Scanning for any `/series/`
    // link would misclassify a movie page that links to a related series.
    document
        .select("section.allseasonss, section.allepcont")
        .exists()
}

fn work_kind(url: &reqwest::Url, document: &Document, title: &str) -> MediaKind {
    let decoded = decode(url.as_str());
    if url.path().starts_with("/series/")
        || has_series_section(document)
        || decoded.contains("الحلقة")
        || title.contains("الحلقة")
    {
        MediaKind::Series
    } else {
        MediaKind::Movie
    }
}

fn parse_work(url: &str, html: &str) -> Result<MediaWork, String> {
    let parsed = work_url(url).ok_or_else(|| "Unsupported TopCinema work URL".to_owned())?;
    let document = Document::from(html);
    let title = first_text(
        &document,
        &[".MasterSingleMeta h1.post-title", "h1.post-title"],
    )
    .ok_or_else(|| layout_changed("detail", "a post title in h1.post-title"))?;
    let description = first_attr(&document, "meta[itemprop='description']", "content")
        .map(|value| clean_text(&value))
        .filter(|value| !value.is_empty())
        .or_else(|| first_text(&document, &[".story"]))
        .or_else(|| {
            first_attr(&document, "meta[name='description']", "content")
                .map(|value| clean_text(&value))
        })
        .unwrap_or_default();

    Ok(MediaWork {
        id: work_id(&parsed),
        provider: TOPCINEMA_PROVIDER_ID.to_owned(),
        kind: work_kind(&parsed, &document, &title),
        title,
        url: parsed.to_string(),
        image: poster(&document),
        description,
        genres: genres(&document),
    })
}

/// The first run of digits in `value`, Arabic-Indic digits included.
fn digits(value: &str) -> Option<u32> {
    let number: String = value
        .chars()
        .skip_while(|character| ascii_digit(*character).is_none())
        .map_while(ascii_digit)
        .collect();
    number.parse().ok()
}

fn parse_cards(html: &str, flow: &'static str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    // Listing pages carry exactly one Posts--List; detail pages add a related
    // list further down, so only the first one counts.
    let list = document.select("ul.Posts--List").first();
    if !list.exists() {
        return Err(layout_changed(flow, "a ul.Posts--List listing"));
    }

    let mut cards: Vec<Card> = Vec::new();
    for item in list.select(".Small--Box").iter() {
        let Some(link) = item.select("a[href]").iter().next() else {
            continue;
        };
        let Some(href) = link.attr("href") else {
            continue;
        };
        let Some(url) = work_url(&href) else {
            continue;
        };
        if cards.iter().any(|card| card.url == url.as_str()) {
            continue;
        }
        let title = item
            .select("h3.title")
            .iter()
            .map(|node| text_of(&node))
            .find(|value| !value.is_empty())
            .or_else(|| link.attr("title").map(|value| clean_text(&value)))
            .filter(|value| !value.is_empty())
            .or_else(|| Some(text_of(&link)))
            .filter(|value| !value.is_empty());
        let Some(name) = title else {
            continue;
        };
        // Episode cards show `<div class="number"><span>حلقة</span>27</div>`;
        // series cards reuse the badge as `number Collection` for a season
        // count, which is not an episode.
        let episode = item
            .select(".number")
            .iter()
            .find(|node| !node.has_class("Collection"))
            .and_then(|node| digits(&node.text()))
            .filter(|number| *number > 0);
        cards.push(Card {
            name,
            url: url.to_string(),
            image: lazy_image(&item),
            episode,
        });
    }

    // An empty `ul.Posts--List` is how the theme renders "no results" (an
    // empty search, a page past the end). A list with entries that yield no
    // post card means the card markup changed.
    if cards.is_empty() && list.children().exists() {
        return Err(layout_changed(flow, "at least one Small--Box post card"));
    }
    Ok(cards)
}

fn category_url(kind: &str, page: u32, genre: Option<&str>) -> Result<String, String> {
    if !matches!(kind, "movies" | "series") {
        return Err("Unsupported TopCinema catalog type".to_owned());
    }
    // `/category/movies/` now redirects to itself; the listings moved to
    // `/movies/` and `/series/`. Genre archives mix movies and series.
    let mut path = match genre.map(str::trim).filter(|value| !value.is_empty()) {
        Some(genre) => {
            if !genre.chars().all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '%')
            }) {
                return Err("Unsupported TopCinema genre filter".to_owned());
            }
            format!("/genre/{}/", genre.trim_matches('/'))
        }
        None => format!("/{kind}/"),
    };
    if page > 1 {
        path.push_str(&format!("page/{page}/"));
    }
    Ok(path)
}

/// Page loads feed the provider health shown in Settings.
async fn get_page(path: &str) -> Result<String, String> {
    let url = site_url(path).ok_or_else(|| "Unsupported TopCinema request URL".to_owned())?;
    SITE.get(&url).await
}

fn ascii_digit(character: char) -> Option<char> {
    match character {
        '0'..='9' => Some(character),
        '٠'..='٩' => char::from_u32(character as u32 - 0x0660 + 0x30),
        '۰'..='۹' => char::from_u32(character as u32 - 0x06f0 + 0x30),
        _ => None,
    }
}

/// The number written right after a marker word ("الحلقة 12", "الحلقة-7-…").
/// Only the first run of digits counts, and only when it follows the marker
/// directly: "الحلقة 7 الموسم 2" is 7 and "-7-مترجمة-1080p" is 7 (all digits
/// used to be joined into 72 and 71080). For "12.5" this reads 12.
fn leading_number(value: &str) -> Option<u32> {
    let rest = value.trim_start_matches(|character: char| {
        character.is_whitespace() || matches!(character, '-' | '_' | ':' | '.')
    });
    let number: String = rest.chars().map_while(ascii_digit).collect();
    number.parse::<u32>().ok().filter(|number| *number > 0)
}

fn episode_number(label: &str, url: &str) -> Option<u32> {
    let decoded = decode(url);
    label
        .split_once("الحلقة")
        .and_then(|(_, rest)| leading_number(rest))
        .or_else(|| {
            decoded
                .split_once("الحلقة")
                .and_then(|(_, rest)| leading_number(rest))
        })
}

fn ordinal_unit(word: &str) -> Option<u32> {
    let word = word.replace(['أ', 'إ', 'آ'], "ا");
    Some(match word.as_str() {
        "الاول" | "الحادي" => 1,
        "الثاني" => 2,
        "الثالث" => 3,
        "الرابع" => 4,
        "الخامس" => 5,
        "السادس" => 6,
        "السابع" => 7,
        "الثامن" => 8,
        "التاسع" => 9,
        _ => return None,
    })
}

/// Reads "الموسم-2", "الموسم الثاني", "الموسم-الثاني-عشر" (12) and so on.
/// Matching whole words matters: "الثاني عشر" used to read as season 2.
fn season_number(url: &str) -> u32 {
    let decoded = decode(url);
    let Some((_, rest)) = decoded.split_once("الموسم") else {
        return 1;
    };
    let mut words = rest
        .split(|character: char| character.is_whitespace() || matches!(character, '-' | '_' | '/'))
        .filter(|word| !word.is_empty());
    let Some(first) = words.next() else {
        return 1;
    };
    if let Some(number) = leading_number(first) {
        return number;
    }
    let normalized = first.replace(['أ', 'إ', 'آ'], "ا");
    match normalized.as_str() {
        "العاشر" => return 10,
        "العشرون" | "العشرين" => return 20,
        _ => {}
    }
    match (ordinal_unit(first), words.next()) {
        (Some(unit), Some("عشر")) => 10 + unit,
        (Some(unit), _) if normalized != "الحادي" => unit,
        _ => 1,
    }
}

/// One season card from `section.allseasonss`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SeasonLink {
    number: u32,
    url: String,
}

fn season_links(document: &Document) -> Vec<SeasonLink> {
    let mut seasons: Vec<SeasonLink> = Vec::new();
    for card in document
        .select("section.allseasonss .Small--Box.Season")
        .iter()
    {
        let Some(href) = card
            .select("a[href]")
            .iter()
            .find_map(|link| link.attr("href").map(|value| value.to_string()))
        else {
            continue;
        };
        let Some(url) = work_url(&href).filter(|url| url.path().starts_with("/series/")) else {
            continue;
        };
        let number = card
            .select(".epnum")
            .iter()
            .find_map(|node| digits(&node.text()))
            .filter(|number| *number > 0)
            .unwrap_or_else(|| season_number(url.as_str()));
        if seasons
            .iter()
            .any(|season| season.number == number || season.url == url.as_str())
        {
            continue;
        }
        seasons.push(SeasonLink {
            number,
            url: url.to_string(),
        });
    }
    seasons.sort_by_key(|season| season.number);
    seasons.truncate(MAX_SEASONS);
    seasons
}

/// The episodes in a page's `section.allepcont` block, all filed under
/// `season`. Season and episode pages both carry the block.
fn season_episodes(document: &Document, work_id: &str, season: u32) -> Vec<Episode> {
    let mut episodes: Vec<Episode> = Vec::new();
    for link in document.select("section.allepcont a[href]").iter() {
        let Some(href) = link.attr("href") else {
            continue;
        };
        let Some(url) = work_url(&href).filter(|url| !url.path().starts_with("/series/")) else {
            continue;
        };
        let label = link
            .select(".epnum")
            .iter()
            .map(|node| text_of(&node))
            .find(|value| !value.is_empty())
            .or_else(|| link.attr("title").map(|value| clean_text(&value)))
            .unwrap_or_else(|| text_of(&link));
        let Some(number) = episode_number(&label, url.as_str()) else {
            continue;
        };
        if episodes.iter().any(|episode| episode.number == number) {
            continue;
        }
        let season_id = format!("{work_id}:season:{season}");
        episodes.push(Episode {
            id: format!("{season_id}:episode:{number}"),
            number,
            name: label,
            url: url.to_string(),
            season_id: Some(season_id.clone()),
            season_number: Some(season),
            season_title: Some(format!("Season {season}")),
        });
    }
    episodes
}

fn seasons_from_episodes(work_id: &str, episodes: &[Episode]) -> Vec<Season> {
    let mut seasons: Vec<Season> = Vec::new();
    for episode in episodes {
        let number = episode.season_number.unwrap_or(1);
        if let Some(season) = seasons.iter_mut().find(|season| season.number == number) {
            season.episodes.push(episode.clone());
        } else {
            seasons.push(Season {
                id: format!("{work_id}:season:{number}"),
                number,
                title: episode
                    .season_title
                    .clone()
                    .unwrap_or_else(|| format!("Season {number}")),
                episodes: vec![episode.clone()],
            });
        }
    }
    seasons.sort_by_key(|season| season.number);
    seasons
}

/// Builds the detail for `url` from its page and, for a series, the season
/// pages listed on it (`(season number, html)`). With no season pages the
/// page's own episode list is used, and a lone episode post stands for
/// itself.
fn parse_detail(url: &str, html: &str, season_pages: &[(u32, String)]) -> Result<Anime, String> {
    let work = parse_work(url, html)?;
    let (episodes, seasons, playback_item) = match work.kind {
        MediaKind::Movie => (
            Vec::new(),
            Vec::new(),
            Some(PlaybackItem {
                id: format!("{}:movie", work.id),
                work_id: work.id.clone(),
                number: 1,
                title: work.title.clone(),
                url: work.url.clone(),
            }),
        ),
        MediaKind::Series => {
            let mut episodes: Vec<Episode> = Vec::new();
            for (season, page) in season_pages {
                let document = Document::from(page.as_str());
                for episode in season_episodes(&document, &work.id, *season) {
                    if !episodes.iter().any(|existing| {
                        existing.number == episode.number
                            && existing.season_number == episode.season_number
                    }) {
                        episodes.push(episode);
                    }
                }
            }
            if season_pages.is_empty() {
                let document = Document::from(html);
                episodes = season_episodes(&document, &work.id, season_number(&work.url));
            }
            if episodes.is_empty() {
                if work.url.starts_with(&format!("{BASE}/series/")) {
                    return Err(layout_changed(
                        "series detail",
                        "season pages with episodes in section.allepcont",
                    ));
                }
                let number = episode_number(&work.title, &work.url).unwrap_or(1);
                let season = season_number(&work.url);
                let season_id = format!("{}:season:{season}", work.id);
                episodes.push(Episode {
                    id: format!("{season_id}:episode:{number}"),
                    number,
                    name: work.title.clone(),
                    url: work.url.clone(),
                    season_id: Some(season_id.clone()),
                    season_number: Some(season),
                    season_title: Some(format!("Season {season}")),
                });
            }
            episodes.sort_by_key(|episode| (episode.season_number, episode.number));
            let seasons = seasons_from_episodes(&work.id, &episodes);
            (episodes, seasons, None)
        }
        MediaKind::Anime => return Err("TopCinema does not serve an anime catalog".to_owned()),
    };

    Ok(Anime {
        name: work.title.clone(),
        work,
        episodes,
        seasons,
        playback_item,
        related: Vec::new(),
    })
}

fn embed_url(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value).ok()?;
    let host = url.host_str()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
        || host.eq_ignore_ascii_case("localhost")
        || host.parse::<std::net::IpAddr>().is_ok()
        || host.split('.').count() < 2
    {
        return None;
    }
    Some(url)
}

/// One `li.server--item` on a watch page. `embed` is filled in for the active
/// server, whose iframe is already in the page.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ServerEntry {
    post_id: String,
    index: String,
    label: String,
    embed: Option<String>,
}

fn small_number(value: &str, max_len: usize) -> Option<String> {
    let value = value.trim();
    (!value.is_empty() && value.len() <= max_len && value.chars().all(|c| c.is_ascii_digit()))
        .then(|| value.to_owned())
}

fn parse_watch_page(html: &str) -> Result<Vec<ServerEntry>, String> {
    let document = Document::from(html);
    let list = document.select(".watch--servers--list");
    if !list.exists() {
        return Err(layout_changed(
            "playback",
            "a watch--servers--list with li.server--item servers",
        ));
    }

    let mut entries: Vec<ServerEntry> = Vec::new();
    let mut active: Option<usize> = None;
    for item in list.select("li.server--item").iter() {
        let (Some(post_id), Some(index)) = (
            item.attr("data-id")
                .and_then(|value| small_number(&value, 12)),
            item.attr("data-server")
                .and_then(|value| small_number(&value, 4)),
        ) else {
            continue;
        };
        if entries
            .iter()
            .any(|entry| entry.post_id == post_id && entry.index == index)
        {
            continue;
        }
        let label = item
            .select("span")
            .iter()
            .map(|node| text_of(&node))
            .find(|value| !value.is_empty())
            .unwrap_or_else(|| format!("Server {}", entries.len() + 1));
        if active.is_none() && item.has_class("active") {
            active = Some(entries.len());
        }
        entries.push(ServerEntry {
            post_id,
            index,
            label,
            embed: None,
        });
    }
    if entries.is_empty() {
        return Err(layout_changed(
            "playback",
            "li.server--item servers with data-id and data-server",
        ));
    }

    if let Some(src) = first_attr(&document, ".player--iframe iframe[src]", "src") {
        entries[active.unwrap_or(0)].embed = Some(src);
    }
    Ok(entries)
}

/// `Server.php` answers with a bare `<iframe src="…">`; an unknown server
/// index comes back with an empty `src`.
fn parse_server_response(html: &str) -> Option<String> {
    first_attr(&Document::from(html), "iframe[src]", "src")
}

fn embed_source(label: String, url: reqwest::Url) -> Source {
    let host = url.host_str().unwrap_or_default().to_owned();
    Source {
        label: label.clone(),
        res: None,
        premium: false,
        src: url.to_string(),
        provider_id: TOPCINEMA_PROVIDER_ID.to_owned(),
        server_id: host,
        server_name: label,
        target: PlaybackTarget::Embed {
            url: url.to_string(),
            provider: crate::scrape::parsing::urls::FILEHOST_EMBEDS.to_owned(),
        },
        mime: None,
        headers: BTreeMap::new(),
        referer: None,
        subtitles: Vec::new(),
        audio_tracks: Vec::new(),
        transcript: None,
        proxied: false,
    }
}

/// Turns resolved servers into embed sources. Every server is kept unless its
/// URL is invalid or its host is not on the reviewed allowlist.
fn sources_from_servers(servers: Vec<ServerEntry>) -> Result<Vec<Source>, String> {
    let mut sources: Vec<Source> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for server in servers {
        let Some(raw) = server.embed.filter(|value| !value.trim().is_empty()) else {
            skipped.push(format!("{} (no iframe)", server.label));
            continue;
        };
        let Some(url) = embed_url(raw.trim()) else {
            skipped.push("invalid embed URL".to_owned());
            continue;
        };
        if crate::scrape::parsing::urls::embedded_player_provider(url.as_str())
            != Some(crate::scrape::parsing::urls::FILEHOST_EMBEDS)
        {
            // The site rotates third-party hosts; an unreviewed host must never
            // reach the iframe. Keep the reviewed servers and report the rest.
            skipped.push(url.host_str().unwrap_or_default().to_owned());
            continue;
        }
        let label = if server.label.is_empty() {
            url.host_str().unwrap_or_default().to_owned()
        } else {
            server.label
        };
        sources.push(embed_source(label, url));
    }

    if sources.is_empty() {
        return Err(if skipped.is_empty() {
            layout_changed("playback", "at least one HTTPS embed server")
        } else {
            format!(
                "TopCinema playback exposed no allowlisted HTTPS embed servers; skipped: {}.",
                skipped.join(", ")
            )
        });
    }
    Ok(sources)
}

/// Asks the theme's AJAX handler for one server's iframe. It answers with an
/// empty body unless the request looks like the page's own XHR (both
/// `X-Requested-With` and a same-site `Referer`).
async fn fetch_server_embed(
    referer: String,
    post_id: String,
    index: String,
) -> Result<Option<String>, String> {
    let endpoint = reqwest::Url::parse(SERVER_ENDPOINT).map_err(|error| error.to_string())?;
    let referer = reqwest::Url::parse(&referer).map_err(|error| error.to_string())?;
    let body = SITE
        .post_form(&endpoint, &referer, &[("id", &post_id), ("i", &index)])
        .await?;
    Ok(parse_server_response(&body))
}

async fn resolve_servers(watch: &reqwest::Url, mut servers: Vec<ServerEntry>) -> Vec<ServerEntry> {
    let pending: Vec<usize> = servers
        .iter()
        .enumerate()
        .filter(|(_, server)| server.embed.is_none())
        .map(|(position, _)| position)
        .collect();
    for chunk in pending.chunks(PARALLEL_REQUESTS) {
        let mut tasks = tokio::task::JoinSet::new();
        for &position in chunk {
            let server = &servers[position];
            let request = fetch_server_embed(
                watch.to_string(),
                server.post_id.clone(),
                server.index.clone(),
            );
            tasks.spawn(async move { (position, request.await) });
        }
        while let Some(joined) = tasks.join_next().await {
            // A failed lookup leaves `embed` empty, and the server is then
            // reported as skipped instead of failing the whole list.
            if let Ok((position, Ok(embed))) = joined {
                servers[position].embed = embed;
            }
        }
    }
    servers
}

fn offers_from_sources(sources: Vec<Source>) -> Vec<PlaybackOffer> {
    sources
        .into_iter()
        .map(|source| {
            let server = reqwest::Url::parse(&source.src)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned));
            let embed = matches!(source.target, PlaybackTarget::Embed { .. });
            PlaybackOffer {
                label: source.label,
                resolution: None,
                url: source.src,
                mime: source.mime,
                headers: source.headers,
                referer: source.referer,
                server,
                embed,
                subtitles: source.subtitles,
                audio_tracks: source.audio_tracks,
                transcript: source.transcript,
            }
        })
        .collect()
}

async fn fetch_search(query: &str) -> Result<Vec<Card>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("TopCinema search query is too long".to_owned());
    }
    let html = get_page(&format!("/?s={}", urlencoding::encode(query))).await?;
    parse_cards(&html, "search")
}

async fn fetch_home() -> Result<Home, String> {
    let movies = get_page(&category_url("movies", 1, None)?).await?;
    let series = get_page(&category_url("series", 1, None)?).await?;
    let movies = parse_cards(&movies, "home movies")?;
    let series = parse_cards(&series, "home series")?;
    let mut rails = Vec::new();
    if !movies.is_empty() {
        rails.push(Rail {
            title: "Movies".to_owned(),
            items: movies,
        });
    }
    if !series.is_empty() {
        rails.push(Rail {
            title: "Series".to_owned(),
            items: series,
        });
    }
    if rails.is_empty() {
        return Err("TopCinema home returned no titles".to_owned());
    }
    Ok(Home {
        rails,
        warnings: Vec::new(),
    })
}

async fn fetch_browse(
    page: u32,
    genre: Option<String>,
    catalog_type: Option<String>,
) -> Result<crate::scrape::BrowseResult, String> {
    let types: &[&str] = match catalog_type.as_deref() {
        Some("movies") => &["movies"],
        Some("series") => &["series"],
        None => &["movies", "series"],
        Some(_) => return Err("Unsupported TopCinema catalog type".to_owned()),
    };
    let mut items: Vec<Card> = Vec::new();
    let mut fetched: Vec<String> = Vec::new();
    for kind in types {
        let path = category_url(kind, page, genre.as_deref())?;
        // A genre archive is the same page for both types.
        if fetched.contains(&path) {
            continue;
        }
        let html = get_page(&path).await?;
        fetched.push(path);
        for card in parse_cards(&html, "category")? {
            if !items.iter().any(|existing| existing.url == card.url) {
                items.push(card);
            }
        }
    }
    Ok(crate::scrape::BrowseResult {
        items,
        sort_options: Vec::new(),
        selected_sort: None,
        ascending: None,
    })
}

/// Fetches every season page listed on a series page. The page itself is
/// reused when it is one of the seasons.
async fn fetch_season_pages(
    links: Vec<SeasonLink>,
    current_url: &str,
    current_html: &str,
) -> Result<Vec<(u32, String)>, String> {
    let mut pages: Vec<(u32, String)> = Vec::with_capacity(links.len());
    let mut pending: Vec<SeasonLink> = Vec::new();
    for link in links {
        if link.url == current_url {
            pages.push((link.number, current_html.to_owned()));
        } else {
            pending.push(link);
        }
    }
    for chunk in pending.chunks(PARALLEL_REQUESTS) {
        let mut tasks = tokio::task::JoinSet::new();
        for link in chunk.iter().cloned() {
            tasks.spawn(async move { (link.number, get_page(&link.url).await) });
        }
        while let Some(joined) = tasks.join_next().await {
            let (number, page) =
                joined.map_err(|error| format!("TopCinema season request failed: {error}"))?;
            pages.push((number, page?));
        }
    }
    pages.sort_by_key(|(number, _)| *number);
    Ok(pages)
}

async fn fetch_detail(url: &str) -> Result<Anime, String> {
    let Some(canonical) = work_url(url) else {
        return Err("Unsupported TopCinema work URL".to_owned());
    };
    let html = get_page(url).await?;
    let work = parse_work(url, &html)?;
    if work.kind != MediaKind::Series {
        return parse_detail(url, &html, &[]);
    }
    let links = season_links(&Document::from(html.as_str()));
    let pages = fetch_season_pages(links, canonical.as_str(), &html).await?;
    parse_detail(url, &html, &pages)
}

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    let Some(post) = work_url(url) else {
        return Err("Unsupported TopCinema playback URL".to_owned());
    };
    let watch = watch_url(&post);
    let html = get_page(watch.as_str()).await?;
    let servers = parse_watch_page(&html)?;
    let poster = poster(&Document::from(html.as_str()));
    let servers = resolve_servers(&watch, servers).await;
    let sources =
        crate::providers::embeds::prefer_own_player(sources_from_servers(servers)?, &format!("{BASE}/")).await;
    if sources.is_empty() {
        return Err("TopCinema no longer has a working video for this title. Try another provider.".to_owned());
    }
    Ok(EpisodeData {
        sources,
        poster,
        thumbs: String::new(),
        thumbnail_page: String::new(),
        transcript: None,
    })
}

async fn build_playback_items(work: &MediaWork) -> Result<Vec<PlaybackItem>, String> {
    if work.kind == MediaKind::Movie {
        return Ok(vec![PlaybackItem {
            id: format!("{}:movie", work.id),
            work_id: work.id.clone(),
            number: 1,
            title: work.title.clone(),
            url: work.url.clone(),
        }]);
    }

    let detail = fetch_detail(&work.url).await?;
    if detail.episodes.is_empty() {
        return Err("TopCinema series returned no episodes".to_owned());
    }
    Ok(detail
        .episodes
        .into_iter()
        .map(|episode| PlaybackItem {
            id: episode.id,
            work_id: work.id.clone(),
            number: episode.number,
            title: episode.name,
            url: episode.url,
        })
        .collect())
}

pub struct TopCinemaAdapter;

impl ProviderAdapter for TopCinemaAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: TOPCINEMA_PROVIDER_ID.to_owned(),
            name: "TopCinema".to_owned(),
            capabilities: Capabilities::topcinema(),
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { get_page(&category_url("movies", 1, None)?).await.map(|_| ()) })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(fetch_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, crate::scrape::BrowseFilterOptions> {
        Box::pin(async {
            Ok(crate::scrape::BrowseFilterOptions {
                genres: Vec::new(),
                types: vec![
                    crate::scrape::BrowseFilterOption {
                        value: "movies".to_owned(),
                        label: "Movies".to_owned(),
                    },
                    crate::scrape::BrowseFilterOption {
                        value: "series".to_owned(),
                        label: "Series".to_owned(),
                    },
                ],
            })
        })
    }

    fn browse(
        &self,
        page: u32,
        genre: Option<String>,
        catalog_type: Option<String>,
        _sort_value: Option<String>,
        _ascending: Option<bool>,
    ) -> AdapterFuture<'_, crate::scrape::BrowseResult> {
        Box::pin(fetch_browse(page, genre, catalog_type))
    }

    fn search(&self, query: String) -> AdapterFuture<'_, Vec<Card>> {
        Box::pin(async move { fetch_search(&query).await })
    }

    fn anime(&self, url: String) -> AdapterFuture<'_, Anime> {
        Box::pin(async move { fetch_detail(&url).await })
    }

    fn episode(&self, _app: AppHandle, url: String) -> AdapterFuture<'_, EpisodeData> {
        Box::pin(async move { fetch_episode(&url).await })
    }

    fn image(&self, url: String) -> AdapterFuture<'_, super::ImageData> {
        Box::pin(async move { fetch_image(&url).await })
    }

    fn owns_image_host(&self, host: &str) -> bool {
        is_image_host(host)
    }

    fn work(&self, url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async move {
            if work_url(&url).is_none() {
                return Err("Unsupported TopCinema work URL".to_owned());
            }
            let html = get_page(&url).await?;
            Ok(Some(parse_work(&url, &html)?))
        })
    }

    fn playback_items(&self, work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async move { build_playback_items(&work).await.map(Some) })
    }

    fn playback_offers(
        &self,
        _app: AppHandle,
        item: PlaybackItem,
    ) -> AdapterFuture<'_, Option<Vec<PlaybackOffer>>> {
        Box::pin(async move {
            let playback = fetch_episode(&item.url).await?;
            Ok(Some(offers_from_sources(playback.sources)))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CATEGORY: &str = include_str!("../../tests/fixtures/topcinema/category.html");
    const SEARCH: &str = include_str!("../../tests/fixtures/topcinema/search.html");
    const SEARCH_EMPTY: &str = include_str!("../../tests/fixtures/topcinema/search-empty.html");
    const MOVIE: &str = include_str!("../../tests/fixtures/topcinema/movie.html");
    const SERIES: &str = include_str!("../../tests/fixtures/topcinema/series.html");
    const SEASON: &str = include_str!("../../tests/fixtures/topcinema/season.html");
    const EPISODE: &str = include_str!("../../tests/fixtures/topcinema/episode.html");
    const WATCH: &str = include_str!("../../tests/fixtures/topcinema/watch.html");

    /// Season 1 of the series fixture, trimmed to two episodes.
    const SEASON_ONE: &str = r#"<section class="allepcont getMoreByScroll"><div class="row">
        <a href="https://topcineema.co/%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%a7%d9%88%d9%84-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-2-%d9%85%d8%aa%d8%b1%d8%ac%d9%85%d8%a9/" title="مسلسل Fringe الموسم الاول الحلقة 2 مترجمة">
            <div class="ep-info"><h2>مسلسل Fringe الموسم الاول الحلقة 2 مترجمة</h2></div>
            <div class="epnum"> <span>الحلقة</span> 2 </div>
        </a>
        <a href="https://topcineema.co/%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%a7%d9%88%d9%84-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-1-%d9%85%d8%aa%d8%b1%d8%ac%d9%85%d8%a9/" title="مسلسل Fringe الموسم الاول الحلقة 1 مترجمة">
            <div class="ep-info"><h2>مسلسل Fringe الموسم الاول الحلقة 1 مترجمة</h2></div>
            <div class="epnum"> <span>الحلقة</span> 1 </div>
        </a>
    </div></section>"#;

    fn movie_url() -> &'static str {
        "https://topcineema.co/%d9%81%d9%8a%d9%84%d9%85-toy-story-3-2010-%d9%85%d8%aa%d8%b1%d8%ac%d9%85-%d8%a7%d9%88%d9%86-%d9%84%d8%a7%d9%8a%d9%86/"
    }

    fn series_url() -> &'static str {
        "https://topcineema.co/series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/"
    }

    fn season_two_url() -> &'static str {
        "https://topcineema.co/series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%ab%d8%a7%d9%86%d9%8a-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/"
    }

    fn episode_url() -> &'static str {
        "https://topcineema.co/%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%b1%d8%a7%d8%a8%d8%b9-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-22-%d9%88%d8%a7%d9%84%d8%a7%d8%ae%d9%8a%d8%b1%d8%a9-%d9%85%d8%aa%d8%b1%d8%ac%d9%85%d8%a9/"
    }

    /// `Anime` has no `Debug`, so `expect_err` is not available.
    fn detail_error(result: Result<Anime, String>) -> String {
        match result {
            Ok(detail) => panic!("unexpectedly parsed {}", detail.work.url),
            Err(error) => error,
        }
    }

    fn server(index: &str, label: &str, embed: Option<&str>) -> ServerEntry {
        ServerEntry {
            post_id: "267535".to_owned(),
            index: index.to_owned(),
            label: label.to_owned(),
            embed: embed.map(str::to_owned),
        }
    }

    #[test]
    fn category_cards_keep_absolute_urls_and_lazy_posters() {
        let cards = parse_cards(CATEGORY, "category").expect("category parses");
        // The repeated card and the genre link are dropped.
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].name, "فيلم Toy Story 3 2010 مترجم اون لاين");
        assert_eq!(cards[0].url, movie_url());
        assert_eq!(
            cards[0].image,
            "https://topcineema.co/wp-content/uploads/2026/12/MV5BMTgxOTY4Mjc0MF5BMl5BanBnXkFtZTcwNTA4MDQyMw@@-389x550.jpg"
        );
        assert_eq!(cards[0].episode, None);
        // Only the placeholder cover: no artwork rather than a fake one.
        assert_eq!(cards[2].name, "فيلم The Jungle Book 2016 مترجم اون لاين");
        assert_eq!(cards[2].image, "");
        assert!(cards
            .iter()
            .all(|card| card.url.starts_with("https://topcineema.co/")));
        assert!(cards.iter().all(|card| !card.url.contains("/genre/")));
    }

    #[test]
    fn search_cards_mark_episodes_but_not_season_counts() {
        let results = parse_cards(SEARCH, "search").expect("search parses");
        assert_eq!(results.len(), 3);
        assert_eq!(results[0].episode, None);
        assert_eq!(results[1].episode, Some(27));
        assert!(results[1].name.contains("الحلقة 27"));
        assert!(results[2].url.contains("/series/"));
        assert_eq!(results[2].episode, None, "a season count is not an episode");
        assert!(parse_cards(SEARCH_EMPTY, "search")
            .expect("empty search parses")
            .is_empty());
    }

    #[test]
    fn missing_or_changed_listing_containers_are_reported() {
        let error = parse_cards("<html><body><p>new layout</p></body></html>", "search")
            .expect_err("missing list must fail");
        assert!(error.contains("layout changed"), "{error}");

        let error = parse_cards(
            r#"<ul class="Posts--List SixInRow"><div class="NewCard"><a href="https://topcineema.co/x/">x</a></div></ul>"#,
            "category",
        )
        .expect_err("entries without post cards must fail");
        assert!(error.contains("layout changed"), "{error}");

        // The old theme's grid is not accepted any more.
        let error = parse_cards(
            r#"<div class="Grid--WecimaPosts"><div class="GridItem"><a href="https://topcineema.co/x/">x</a></div></div>"#,
            "category",
        )
        .expect_err("old grid must fail");
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn movie_detail_maps_metadata_and_one_playback_item() {
        let detail = parse_detail(movie_url(), MOVIE, &[]).expect("movie parses");
        assert_eq!(detail.work.provider, TOPCINEMA_PROVIDER_ID);
        assert_eq!(detail.work.kind, MediaKind::Movie);
        // The empty schema.org h1 comes first and must not win.
        assert_eq!(detail.work.title, "فيلم Toy Story 3 2010 مترجم اون لاين");
        assert_eq!(detail.work.genres, vec!["كرتون", "كوميدي", "مغامرة"]);
        assert_eq!(
            detail.work.image,
            "https://topcineema.co/wp-content/uploads/2026/12/MV5BMTgxOTY4Mjc0MF5BMl5BanBnXkFtZTcwNTA4MDQyMw@@-460x650.jpg"
        );
        assert!(detail.work.description.starts_with("مشاهدة وتحميل فيلم"));
        let item = detail.playback_item.expect("movie has an item");
        assert_eq!(item.number, 1);
        assert_eq!(item.url, movie_url());
        assert!(detail.episodes.is_empty());
        assert!(detail.seasons.is_empty());
    }

    #[test]
    fn movie_pages_that_link_to_a_related_series_stay_movies() {
        let html = format!("{MOVIE}<a href=\"{}\">related</a>", series_url());
        let detail = parse_detail(movie_url(), &html, &[]).expect("movie parses");
        assert_eq!(detail.work.kind, MediaKind::Movie);
    }

    #[test]
    fn series_pages_list_their_seasons() {
        let links = season_links(&Document::from(SERIES));
        assert_eq!(links.len(), 2);
        assert_eq!(links[0].number, 1);
        assert!(decode(&links[0].url).contains("الموسم-الاول"));
        assert_eq!(links[1].number, 2);
        assert_eq!(links[1].url, season_two_url());
        // Related series in the other tab are not seasons.
        assert!(links.iter().all(|link| !link.url.contains("rookie")));
    }

    #[test]
    fn series_detail_builds_seasons_from_season_pages_and_deduplicates() {
        let pages = vec![(1, SEASON_ONE.to_owned()), (2, SEASON.to_owned())];
        let detail = parse_detail(series_url(), SERIES, &pages).expect("series parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert_eq!(detail.work.title, "مسلسل Fringe مترجم");
        assert_eq!(detail.work.genres, vec!["خيال علمي", "دراما"]);
        assert!(detail.playback_item.is_none());
        // Season 2 repeats episode 2; only unique (season, number) pairs stay.
        let order: Vec<(Option<u32>, u32)> = detail
            .episodes
            .iter()
            .map(|episode| (episode.season_number, episode.number))
            .collect();
        assert_eq!(
            order,
            vec![
                (Some(1), 1),
                (Some(1), 2),
                (Some(2), 1),
                (Some(2), 2),
                (Some(2), 3)
            ]
        );
        assert_eq!(detail.episodes[0].name, "الحلقة 1");
        assert_eq!(
            detail.episodes[0].id,
            "topcinema:series:%d9%85%d8%b3%d9%84%d8%b3%d9%84-fringe-%d9%85%d8%aa%d8%b1%d8%ac%d9%85:season:1:episode:1"
        );
        assert!(detail
            .episodes
            .iter()
            .all(|episode| work_url(&episode.url).is_some() && !episode.url.contains("/series/")));
        assert_eq!(detail.seasons.len(), 2);
        assert_eq!(detail.seasons[0].episodes.len(), 2);
        assert_eq!(detail.seasons[1].number, 2);
        assert_eq!(detail.seasons[1].episodes.len(), 3);
    }

    #[test]
    fn a_season_page_on_its_own_uses_its_episode_list() {
        let detail = parse_detail(season_two_url(), SEASON, &[]).expect("season parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert_eq!(detail.episodes.len(), 3);
        assert!(detail
            .episodes
            .iter()
            .all(|episode| episode.season_number == Some(2)));
    }

    #[test]
    fn series_pages_without_episodes_are_a_layout_change() {
        let error = detail_error(parse_detail(series_url(), SERIES, &[]));
        assert!(error.contains("layout changed"), "{error}");
        let error = detail_error(parse_detail(
            series_url(),
            SERIES,
            &[(1, "<p>empty</p>".to_owned())],
        ));
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn a_lone_episode_post_stands_for_itself() {
        let detail = parse_detail(episode_url(), EPISODE, &[]).expect("episode parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert!(detail.work.title.contains("Fringe"));
        assert_eq!(detail.episodes.len(), 1);
        assert_eq!(detail.episodes[0].number, 22);
        assert_eq!(detail.episodes[0].season_number, Some(4));
        assert_eq!(detail.episodes[0].url, episode_url());
    }

    #[test]
    fn missing_titles_are_a_layout_change() {
        let error = detail_error(parse_detail(
            movie_url(),
            "<h1 itemprop='name' content='x'> </h1>",
            &[],
        ));
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn watch_pages_list_servers_and_carry_the_active_iframe() {
        assert_eq!(
            watch_url(&work_url(movie_url()).unwrap()).as_str(),
            format!("{}watch/", movie_url())
        );
        let servers = parse_watch_page(WATCH).expect("watch page parses");
        assert_eq!(
            servers,
            vec![
                server(
                    "0",
                    "VideoTube",
                    Some("https://down.vidtube.one/embed-1a4247ufqyva.html")
                ),
                server("1", "OkStream", None),
                server("3", "Doodstream", None),
            ]
        );
    }

    #[test]
    fn server_responses_yield_their_iframe() {
        assert_eq!(
            parse_server_response(
                "\t\t<iframe src=\"https://okstream.online/embed-a4gch5k74nim.html\" frameborder=\"0\" allowfullscreen=\"\"></iframe>\n"
            )
            .as_deref(),
            Some("https://okstream.online/embed-a4gch5k74nim.html")
        );
        // An unknown index and a request without the XHR headers.
        assert_eq!(
            parse_server_response("<iframe src=\"\" frameborder=\"0\"></iframe>"),
            None
        );
        assert_eq!(parse_server_response(""), None);
    }

    #[test]
    fn resolved_servers_become_labelled_embeds() {
        let sources = sources_from_servers(vec![
            server(
                "0",
                "VideoTube",
                Some("https://down.vidtube.one/embed-1a4247ufqyva.html"),
            ),
            server(
                "1",
                "OkStream",
                Some("https://okstream.online/embed-a4gch5k74nim.html"),
            ),
            server(
                "2",
                "UpDown",
                Some("https://updown.cam/embed-udd4a8jid5lg-1280x640.html"),
            ),
            server("3", "Doodstream", Some("https://d0o0d.com/e/rkamvumdr7ax")),
            server("4", "Byse", Some("https://byseqekaho.com/e/yeaol9flj826")),
            server("5", "Firestream", Some("https://firestream.to/e/3eMOW-dd")),
            server(
                "6",
                "Streamtape",
                Some("https://streamtape.cc/e/rorJAqlxMMfbjbX"),
            ),
            server(
                "7",
                "LuluStream",
                Some("https://lulustream.com/e/jdxs50l3mtr1"),
            ),
        ])
        .expect("servers resolve");
        assert_eq!(sources.len(), 8);
        assert!(sources
            .iter()
            .all(|source| source.provider_id == TOPCINEMA_PROVIDER_ID));
        assert!(sources.iter().all(|source| matches!(
            &source.target,
            PlaybackTarget::Embed { provider, url } if provider == crate::scrape::parsing::urls::FILEHOST_EMBEDS && *url == source.src
        )));
        assert!(sources.iter().all(|source| source.mime.is_none()));
        assert!(sources.iter().all(|source| source.res.is_none()));
        assert_eq!(sources[0].label, "VideoTube");
        assert_eq!(sources[0].server_id, "down.vidtube.one");
        assert_eq!(
            sources[0].src,
            "https://down.vidtube.one/embed-1a4247ufqyva.html"
        );

        let offers = offers_from_sources(sources);
        assert_eq!(offers.len(), 8);
        assert!(offers.iter().all(|offer| offer.embed));
        assert!(offers.iter().all(|offer| offer.mime.is_none()));
        assert!(offers.iter().all(|offer| offer.resolution.is_none()));
        assert_eq!(offers[3].server.as_deref(), Some("d0o0d.com"));
        assert_eq!(offers[3].label, "Doodstream");
    }

    #[test]
    fn older_posts_use_their_own_reviewed_hosts() {
        let sources = sources_from_servers(vec![
            server("3", "OK", Some("https://ok.ru/videoembed/6988493818565")),
            server(
                "4",
                "Uqload",
                Some("https://uqload.io/embed-8f86630exopi.html"),
            ),
            server(
                "5",
                "Uptostream",
                Some("https://uptostream.com/iframe/on097nehyru3"),
            ),
            server(
                "6",
                "Streamhide",
                Some("https://streamhide.online/e/gkua3pzj2pcs"),
            ),
            server("7", "Mixdrop", Some("https://mixdrop.ps/e/pjk1jw1daqpok0")),
        ])
        .expect("older servers resolve");
        assert_eq!(sources.len(), 5);
    }

    #[test]
    fn missing_watch_servers_or_invalid_embeds_are_reported() {
        let error = parse_watch_page("<html><body><p>no players</p></body></html>")
            .expect_err("missing container must fail");
        assert!(error.contains("layout changed"), "{error}");

        let error = parse_watch_page(
            r#"<div class="watch--servers--list"><ul><li class="server--item" data-id="x" data-server="0"><span>Bad</span></li></ul></div>"#,
        )
        .expect_err("servers without numeric ids must fail");
        assert!(error.contains("layout changed"), "{error}");

        let error = sources_from_servers(vec![server(
            "0",
            "Bad",
            Some("http://insecure.example/e/1"),
        )])
        .expect_err("no valid embed must fail");
        assert!(
            error.contains("no allowlisted HTTPS embed servers"),
            "{error}"
        );

        let error = sources_from_servers(vec![server(
            "0",
            "Unknown",
            Some("https://attacker.example/e/1"),
        )])
        .expect_err("only unknown hosts must fail");
        assert!(error.contains("skipped: attacker.example"), "{error}");

        let error = sources_from_servers(vec![server("1", "OkStream", None)])
            .expect_err("unresolved servers must fail");
        assert!(error.contains("OkStream (no iframe)"), "{error}");
    }

    #[test]
    fn unreviewed_hosts_are_skipped_but_reviewed_servers_still_play() {
        let sources = sources_from_servers(vec![
            server("0", "Unknown", Some("https://attacker.example/e/1")),
            server(
                "1",
                "Lookalike",
                Some("https://ok.ru.attacker.example/videoembed/1"),
            ),
            server("2", "OkStream", None),
            server("3", "Doodstream", Some("https://d0o0d.com/e/known")),
        ])
        .expect("reviewed server survives");
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].label, "Doodstream");
        assert_eq!(sources[0].src, "https://d0o0d.com/e/known");
    }

    #[test]
    fn pagination_builds_page_urls_and_rejects_unknown_types() {
        assert_eq!(category_url("movies", 1, None).unwrap(), "/movies/");
        assert_eq!(category_url("movies", 2, None).unwrap(), "/movies/page/2/");
        assert_eq!(category_url("series", 3, None).unwrap(), "/series/page/3/");
        assert_eq!(
            category_url("movies", 2, Some("%d9%83%d8%b1%d8%aa%d9%88%d9%86")).unwrap(),
            "/genre/%d9%83%d8%b1%d8%aa%d9%88%d9%86/page/2/"
        );
        assert_eq!(
            category_url("series", 1, Some("music")).unwrap(),
            "/genre/music/"
        );
        assert!(category_url("anime", 1, None).is_err());
        assert!(category_url("movies", 1, Some("bad/segment")).is_err());
    }

    #[test]
    fn work_urls_are_canonical_and_reject_lookalikes() {
        assert!(work_url(movie_url()).is_some());
        assert!(work_url(series_url()).is_some());
        assert!(work_url(season_two_url()).is_some());
        assert!(work_url(episode_url()).is_some());
        let watch = format!("{}watch/", movie_url());
        let download = format!("{}download/", movie_url());
        let list = format!("{}list/", series_url());
        for url in [
            "https://topcineema.co/",
            "https://topcineema.co/movies/",
            "https://topcineema.co/movies/page/2/",
            "https://topcineema.co/series/",
            "https://topcineema.co/recent/",
            "https://topcineema.co/category/movies/",
            "https://topcineema.co/category/anime-series/",
            "https://topcineema.co/genre/music/",
            "https://topcineema.co/Quality/1080p-web-dl/",
            "https://topcineema.co/release-year/2010/",
            "https://topcineema.co/actor/tom-hanks/",
            "https://topcineema.co/wp-content/uploads/a.jpg",
            "https://topcineema.co/feed/",
            "https://topcineema.co/?s=batman",
            "https://topcineema.co/?p=267535",
            watch.as_str(),
            download.as_str(),
            list.as_str(),
            "https://topcineema.co.evil.example/film/",
            "http://topcineema.co/film/",
            "https://user@topcineema.co/film/",
            "https://topcineema.co:8443/film/",
            "https://topcineema.co/film/#fragment",
        ] {
            assert!(work_url(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn old_links_move_to_the_current_host() {
        let slug = "%d9%85%d8%b3%d9%84%d8%b3%d9%84-death-inc";
        for host in ALIAS_HOSTS {
            let series = work_url(&format!("https://{host}/series/{slug}/"))
                .unwrap_or_else(|| panic!("{host} series link is rewritten"));
            assert_eq!(series.as_str(), format!("{BASE}/series/{slug}/"));
            assert_eq!(work_id(&series), format!("topcinema:series:{slug}"));
            // Every request goes through this check, so none reaches the old host.
            assert!(SITE.owns(&series), "{host}");
            assert!(SITE.owns(&watch_url(&series)), "{host}");

            assert!(is_image_host(host), "{host}");
            let poster = site_url(&format!("https://{host}/wp-content/uploads/a.jpg"));
            assert_eq!(
                poster.as_ref().map(|url| url.as_str()),
                Some("https://topcineema.co/wp-content/uploads/a.jpg")
            );

            assert!(work_url(&format!("http://{host}/film/")).is_none());
            assert!(work_url(&format!("https://{host}:8443/film/")).is_none());
            assert!(work_url(&format!("https://{host}.evil.example/film/")).is_none());
        }
    }

    #[test]
    fn a_title_saved_under_an_old_link_opens_like_a_new_one() {
        let html = include_str!("../../tests/fixtures/topcinema/movie.html");
        let old = movie_url().replace(BASE, "https://topcineema.com");
        let moved = parse_detail(&old, html, &[]).expect("old link parses");
        let current = parse_detail(movie_url(), html, &[]).expect("current link parses");
        assert_eq!(moved.work.url, movie_url());
        assert_eq!(moved.work.id, current.work.id);
        assert_eq!(
            moved.playback_item.map(|item| (item.id, item.url)),
            current.playback_item.map(|item| (item.id, item.url))
        );
    }

    #[test]
    fn episode_numbers_accept_arabic_indic_digits_and_skip_unparseable_entries() {
        assert_eq!(
            episode_number("الحلقة 12", "https://topcineema.co/x/"),
            Some(12)
        );
        assert_eq!(
            episode_number("الحلقة ٤", "https://topcineema.co/x/"),
            Some(4)
        );
        assert_eq!(
            episode_number(
                "",
                "https://topcineema.co/%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-7/"
            ),
            Some(7)
        );
        assert_eq!(
            episode_number("الحلقة الاخيرة", "https://topcineema.co/x/"),
            None
        );
    }

    #[test]
    fn season_numbers_come_from_the_episode_slug_and_default_to_one() {
        assert_eq!(season_number("https://topcineema.co/x-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%ab%d8%a7%d9%86%d9%8a-%d8%a7-4/"), 2);
        assert_eq!(season_number("https://topcineema.co/x/"), 1);
    }

    #[test]
    fn episode_numbers_use_only_the_number_right_after_the_marker() {
        let page = "https://topcineema.co/x/";
        assert_eq!(episode_number("الحلقة 7 الموسم 2", page), Some(7));
        assert_eq!(episode_number("الحلقة 12.5", page), Some(12));
        assert_eq!(episode_number("الحلقة الاخيرة 1080p", page), None);
        assert_eq!(
            episode_number("", "https://topcineema.co/انمي-x-الحلقة-7-مترجمة-1080p/"),
            Some(7)
        );
    }

    #[test]
    fn season_numbers_read_whole_ordinals_and_digits() {
        let season =
            |slug: &str| season_number(&format!("https://topcineema.co/x-{slug}-الحلقة-1/"));
        assert_eq!(season("الموسم-الثاني"), 2);
        assert_eq!(season("الموسم-الثاني-عشر"), 12);
        assert_eq!(season("الموسم-الحادي-عشر"), 11);
        assert_eq!(season("الموسم-العاشر"), 10);
        assert_eq!(season("الموسم-الأول"), 1);
        assert_eq!(season("الموسم-3"), 3);
        assert_eq!(season("الموسم-٤"), 4);
        assert_eq!(season("الموسم-العشرون"), 20);
    }

    #[test]
    fn entry_reports_topcinema_capabilities() {
        let entry = TopCinemaAdapter.entry();
        assert_eq!(entry.id, TOPCINEMA_PROVIDER_ID);
        assert!(entry.capabilities.movies);
        assert!(entry.capabilities.series);
        assert!(!entry.capabilities.anime);
        assert!(!entry.capabilities.subtitles);
        assert!(entry.capabilities.servers);
        assert!(entry.capabilities.embeds);
    }

    #[tokio::test]
    #[ignore = "requires live topcineema.co; run manually or from the live smoke workflow"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        let movies = &home
            .rails
            .iter()
            .find(|rail| rail.title == "Movies")
            .expect("live home has a Movies rail")
            .items;
        assert!(movies.len() >= 10, "only {} movie cards", movies.len());
        assert!(movies.iter().all(|card| !card.image.is_empty()));
        let movie = fetch_detail(&movies[0].url)
            .await
            .expect("live movie parses");
        assert_eq!(movie.work.kind, MediaKind::Movie);
        assert!(!movie.work.image.is_empty());
        assert!(movie.playback_item.is_some());
        let movie_servers = fetch_episode(&movies[0].url)
            .await
            .expect("live movie servers parse");
        // The active server is in the page; the rest come from Server.php.
        assert!(
            movie_servers.sources.len() >= 2,
            "only {} movie servers",
            movie_servers.sources.len()
        );
        for source in &movie_servers.sources {
            eprintln!("{} {:?} proxied={} {}", source.server_id, source.target, source.proxied, source.label);
        }
        // Embed hosts rotate, but the JW Player hosts are nearly always listed.
        assert!(
            movie_servers
                .sources
                .iter()
                .any(|source| matches!(source.target, PlaybackTarget::Direct { .. })),
            "no movie server plays in the app player"
        );

        let series_card = &home
            .rails
            .iter()
            .find(|rail| rail.title == "Series")
            .expect("live home has a Series rail")
            .items[0];
        assert!(series_card.url.contains("/series/"));
        let series = fetch_detail(&series_card.url)
            .await
            .expect("live series detail parses");
        assert_eq!(series.work.kind, MediaKind::Series);
        assert!(!series.seasons.is_empty());
        assert!(!series.episodes.is_empty());
        let episode = fetch_episode(&series.episodes[0].url)
            .await
            .expect("live episode servers parse");
        assert!(
            episode.sources.len() >= 2,
            "only {} episode servers",
            episode.sources.len()
        );

        let results = fetch_search("death").await.expect("live search parses");
        assert!(!results.is_empty());
        assert!(fetch_search("zzqqxxnotfound")
            .await
            .expect("live empty search parses")
            .is_empty());
        assert!(!fetch_browse(2, None, Some("movies".to_owned()))
            .await
            .expect("live page 2 parses")
            .items
            .is_empty());
        assert!(!fetch_browse(1, None, Some("series".to_owned()))
            .await
            .expect("live series listing parses")
            .items
            .is_empty());
    }

    #[test]
    fn provider_flag_is_on_by_default() {
        if std::env::var("ANIME3RB_ENABLE_TOPCINEMA_PROVIDER").is_err() {
            assert!(provider_enabled());
        }
    }
}
