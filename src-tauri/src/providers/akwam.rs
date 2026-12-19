//! Akwam (akwam.ss, formerly akoam.net) provider adapter.
//!
//! Akwam is a server-rendered Laravel site with Arabic movie and series pages.
//! The site map, as of December 2026:
//!
//! - listings: `/movies`, `/series`, `/recent`, paged with `?page=N` and
//!   filtered with `?category=N` (genre); search is `/search?q=QUERY`. Every
//!   listing renders `div.widget[data-grid] > div.widget-body > … .entry-box`.
//! - titles: `/movie/<id>/<slug>` and `/series/<id>/<slug>`. Each `/series/`
//!   page is one season (its title says "الموسم الثالث"); the site does not
//!   link a season to its sibling seasons, so a series work is that one season.
//!   Its episodes are listed in `#series-episodes` and live at
//!   `/episode/<id>/<series-slug>/<episode-slug>`.
//! - playback: a title or episode page links one `/watch/<watchId>/<id>/<slug>`
//!   page per quality (`a.link-show`). Every watch page carries the same
//!   `<video>` with one `<source type="video/mp4" size="720">` per quality,
//!   pointing at direct MP4 files on rotating `*.dl365s.com` hosts that need no
//!   Referer. Sources are therefore `PlaybackTarget::Direct`.
//! - posters are on `img-akwam.dl365s.com`.
//!
//! A page fetched without its slug answers with a 301 to the canonical slug;
//! the shared client never follows redirects, so [`canonical_page`] resolves
//! that one same-host hop itself. `www.akwam.ss` redirects to plain HTTP and
//! `old.akwam.ss` serves a 404 page for titles, so both are accepted as input
//! only and rewritten to `akwam.ss`.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_AKWAM_PROVIDER=0` hides it.
//! A missing container is treated as a layout change and returned as an error
//! instead of an empty result.


use crate::scrape::parsing::urls::plain_https;
use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer,
    ProviderAdapter, ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::{
    Anime, BrowseFilterOption, BrowseFilterOptions, BrowseResult, Card, Episode, EpisodeData,
    Home, Rail, Season,
};
use dom_query::{Document, Selection};
use std::collections::BTreeMap;
use std::time::Duration;
use tauri::AppHandle;

pub const AKWAM_PROVIDER_ID: &str = "akwam";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_AKWAM_PROVIDER";
const BASE: &str = "https://akwam.ss";
const HOST: &str = "akwam.ss";
/// Hosts accepted in input URLs. Only [`HOST`] is ever fetched.
const INPUT_HOSTS: [&str; 3] = ["akwam.ss", "www.akwam.ss", "old.akwam.ss"];

/// The site's pages and posters, through the shared website plumbing.
pub(crate) const SITE: crate::providers::site::Site = crate::providers::site::Site {
    id: AKWAM_PROVIDER_ID,
    name: "Akwam",
    hosts: &[HOST],
    image_hosts: &["img-akwam.dl365s.com"],
    max_page_bytes: 4 * 1024 * 1024,
};

/// A title page links one watch page per quality, and each watch page lists
/// every quality, so the first one that answers is enough. A few more are
/// tried when one fails.
const MAX_WATCH_PAGES: usize = 3;

const CAPABILITIES: Capabilities = Capabilities {
    movies: true,
    series: true,
    anime: false,
    subtitles: false,
    servers: true,
    embeds: false,
};

/// The `category` filter values of `/movies` and `/series` (both lists are
/// the same), in the site's order.
const GENRES: [(&str, &str); 25] = [
    ("87", "رمضان"),
    ("30", "انمي"),
    ("18", "اكشن"),
    ("71", "مدبلج"),
    ("72", "NETFLIX"),
    ("20", "كوميدي"),
    ("35", "اثارة"),
    ("34", "غموض"),
    ("33", "عائلي"),
    ("88", "اطفال"),
    ("25", "حربي"),
    ("32", "رياضي"),
    ("89", "قصير"),
    ("43", "فانتازيا"),
    ("24", "خيال علمي"),
    ("31", "موسيقى"),
    ("29", "سيرة ذاتية"),
    ("28", "وثائقي"),
    ("27", "رومانسي"),
    ("26", "تاريخي"),
    ("23", "دراما"),
    ("22", "رعب"),
    ("21", "جريمة"),
    ("19", "مغامرة"),
    ("91", "غربي"),
];

/// English names for [`GENRES`]; the app's interface is English.
fn genre_label(value: &str) -> Option<&'static str> {
    Some(match value {
        "87" => "Ramadan",
        "30" => "Anime",
        "18" => "Action",
        "71" => "Dubbed",
        "72" => "Netflix",
        "20" => "Comedy",
        "35" => "Thriller",
        "34" => "Mystery",
        "33" => "Family",
        "88" => "Kids",
        "25" => "War",
        "32" => "Sport",
        "89" => "Short",
        "43" => "Fantasy",
        "24" => "Science Fiction",
        "31" => "Music",
        "29" => "Biography",
        "28" => "Documentary",
        "27" => "Romance",
        "26" => "History",
        "23" => "Drama",
        "22" => "Horror",
        "21" => "Crime",
        "19" => "Adventure",
        "91" => "Western",
        _ => return None,
    })
}

/// Akwam is on unless its flag is set to a false value.
pub fn provider_enabled() -> bool {
    crate::providers::provider_flag_enabled(ENABLE_FLAG)
}

fn layout_changed(flow: &str, expected: &str) -> String {
    SITE.layout_changed(flow, expected)
}

fn decode(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_owned())
}

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn text_of(node: &Selection<'_>) -> String {
    clean_text(&node.text())
}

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

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

/// An Akwam URL on one of the input hosts, rewritten to [`HOST`].
fn site_url(value: &str) -> Option<reqwest::Url> {
    let value = value.trim();
    let mut parsed = if value.starts_with('/') {
        reqwest::Url::parse(&format!("{BASE}{value}")).ok()?
    } else {
        reqwest::Url::parse(value).ok()?
    };
    let host = parsed.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    if !plain_https(&parsed)
        || !INPUT_HOSTS.contains(&host.as_str())
    {
        return None;
    }
    parsed.set_host(Some(HOST)).ok()?;
    Some(parsed)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PageKind {
    Movie,
    Series,
    Episode,
    Watch,
}

/// One recognised Akwam page.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Page {
    kind: PageKind,
    /// The movie, series or episode id; for a watch page, the id of the
    /// movie or episode it plays.
    id: u64,
    /// The watch id of a watch page.
    watch_id: Option<u64>,
    /// Whether the URL carries its slug (Akwam 301s slugless title pages).
    has_slug: bool,
    /// Canonical URL on [`HOST`], without a trailing slash or query.
    url: reqwest::Url,
}

fn numeric_id(segment: &str) -> Option<u64> {
    (!segment.is_empty() && segment.len() <= 12 && segment.bytes().all(|b| b.is_ascii_digit()))
        .then(|| segment.parse().ok())
        .flatten()
        .filter(|id| *id > 0)
}

/// Accepted shapes (slug segments optional, any of [`INPUT_HOSTS`]):
/// `/movie/<id>[/<slug>]`, `/series/<id>[/<slug>]`,
/// `/episode/<id>[/<series-slug>[/<episode-slug>]]` and
/// `/watch/<watchId>/<id>[/<slug>[/<episode-slug>]]`. Queries are rejected.
fn parse_page(value: &str) -> Option<Page> {
    let mut url = site_url(value)?;
    if url.query().is_some() {
        return None;
    }
    let segments: Vec<String> = url
        .path()
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(str::to_owned)
        .collect();
    let (kind, id, watch_id, slugs) = match segments.first().map(String::as_str)? {
        "movie" if (2..=3).contains(&segments.len()) => {
            (PageKind::Movie, numeric_id(&segments[1])?, None, segments.len() - 2)
        }
        "series" if (2..=3).contains(&segments.len()) => {
            (PageKind::Series, numeric_id(&segments[1])?, None, segments.len() - 2)
        }
        "episode" if (2..=4).contains(&segments.len()) => {
            (PageKind::Episode, numeric_id(&segments[1])?, None, segments.len() - 2)
        }
        "watch" if (3..=5).contains(&segments.len()) => (
            PageKind::Watch,
            numeric_id(&segments[2])?,
            Some(numeric_id(&segments[1])?),
            segments.len() - 3,
        ),
        _ => return None,
    };
    url.set_path(&format!("/{}", segments.join("/")));
    Some(Page {
        kind,
        id,
        watch_id,
        has_slug: slugs > 0,
        url,
    })
}

/// A movie or series page: the only pages that are works.
fn work_page(value: &str) -> Option<Page> {
    parse_page(value).filter(|page| matches!(page.kind, PageKind::Movie | PageKind::Series))
}

fn work_id_of(page: &Page) -> String {
    match page.kind {
        PageKind::Series => format!("{AKWAM_PROVIDER_ID}:series:{}", page.id),
        _ => format!("{AKWAM_PROVIDER_ID}:movie:{}", page.id),
    }
}

/// Validates a direct media URL: plain public HTTPS on port 443, never an IP
/// literal or a local name. Akwam rotates its file hosts, so there is no
/// fixed host list.
fn direct_url(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value.trim()).ok()?;
    let host = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    let local = host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal");
    if !plain_https(&url)
        || host.starts_with('[')
        || host.parse::<std::net::IpAddr>().is_ok()
        || local
        || !host.contains('.')
    {
        return None;
    }
    Some(url)
}

fn image_url(value: &str) -> Option<String> {
    let url = direct_url(value)?;
    let host = url.host_str()?;
    SITE.owns_image_host(host).then(|| url.to_string())
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

fn ascii_digit(character: char) -> Option<char> {
    match character {
        '0'..='9' => Some(character),
        '٠'..='٩' => char::from_u32(character as u32 - 0x0660 + 0x30),
        '۰'..='۹' => char::from_u32(character as u32 - 0x06f0 + 0x30),
        _ => None,
    }
}

/// The number written right after a marker word ("حلقة 12", "الحلقة-7").
fn leading_number(value: &str) -> Option<u32> {
    let rest = value.trim_start_matches(|character: char| {
        character.is_whitespace() || matches!(character, '-' | '_' | ':' | '.')
    });
    let number: String = rest.chars().map_while(ascii_digit).collect();
    number.parse::<u32>().ok().filter(|number| *number > 0)
}

/// "حلقة 12 : …" on the series page, else "/الحلقة-12" in the URL.
fn episode_number(label: &str, url: &str) -> Option<u32> {
    let decoded = decode(url);
    label
        .split_once("حلقة")
        .and_then(|(_, rest)| leading_number(rest))
        .or_else(|| {
            decoded
                .rsplit_once("حلقة")
                .and_then(|(_, rest)| leading_number(rest))
        })
}

fn ordinal_unit(word: &str) -> Option<u32> {
    Some(match word {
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

/// Reads "الموسم 2", "الموسم الثالث", "الموسم الثاني عشر" (12) from a title or
/// slug; a title without a season is season 1.
fn season_number(value: &str) -> u32 {
    let decoded = decode(value);
    let Some((_, rest)) = decoded.split_once("الموسم") else {
        return 1;
    };
    let mut words = rest
        .split(|character: char| character.is_whitespace() || matches!(character, '-' | '_' | '/'))
        .filter(|word| !word.is_empty())
        .map(|word| word.replace(['أ', 'إ', 'آ'], "ا"));
    let Some(first) = words.next() else {
        return 1;
    };
    if let Some(number) = leading_number(&first) {
        return number;
    }
    match first.as_str() {
        "العاشر" => return 10,
        "العشرون" | "العشرين" => return 20,
        _ => {}
    }
    match (ordinal_unit(&first), words.next().as_deref()) {
        (Some(unit), Some("عشر")) => 10 + unit,
        (Some(unit), _) if first != "الحادي" => unit,
        _ => 1,
    }
}

fn quality_from_name(value: &str) -> Option<u32> {
    let lowered = value.to_ascii_lowercase();
    [2160, 1080, 720, 480, 360, 240]
        .into_iter()
        .find(|quality| lowered.contains(&format!("{quality}p")))
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

fn card_image(item: &Selection<'_>) -> String {
    item.select(".entry-image img")
        .iter()
        .find_map(|img| {
            img.attr("data-src")
                .map(|value| value.to_string())
                .or_else(|| img.attr("src").map(|value| value.to_string()))
                .filter(|value| !value.contains("placeholder"))
        })
        .and_then(|value| image_url(&value))
        .unwrap_or_default()
}

/// Cards of a listing or search page. Only movie and series cards are kept;
/// shows (`/shows/`), games and programs are not part of this provider.
fn parse_cards(html: &str, flow: &str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    let list = document.select("div.widget[data-grid] > div.widget-body").first();
    if !list.exists() {
        return Err(layout_changed(flow, "a div.widget[data-grid] listing"));
    }

    let boxes = list.select(".entry-box");
    let mut titled = 0usize;
    let mut cards: Vec<Card> = Vec::new();
    for item in boxes.iter() {
        let Some(link) = item
            .select("h3.entry-title a[href], .entry-image a[href]")
            .iter()
            .next()
        else {
            continue;
        };
        titled += 1;
        let Some(page) = link.attr("href").and_then(|href| work_page(&href)) else {
            continue;
        };
        if cards.iter().any(|card| card.url == page.url.as_str()) {
            continue;
        }
        let name = item
            .select("h3.entry-title")
            .iter()
            .map(|node| text_of(&node))
            .find(|value| !value.is_empty())
            .or_else(|| {
                item.select(".entry-image img[alt]")
                    .iter()
                    .find_map(|img| img.attr("alt").map(|value| clean_text(&value)))
            })
            .filter(|value| !value.is_empty());
        let Some(name) = name else {
            continue;
        };
        cards.push(Card {
            name,
            url: page.url.to_string(),
            image: card_image(&item),
            episode: None,
        });
    }

    // An empty list is how the site renders "no results"; boxes without any
    // title link mean the card markup changed.
    if boxes.exists() && titled == 0 {
        return Err(layout_changed(flow, "entry-box cards with an h3.entry-title link"));
    }
    Ok(cards)
}

fn poster(document: &Document) -> String {
    [
        (".movie-cover a[data-fancybox] img", "src"),
        (".movie-cover a[data-fancybox]", "href"),
        ("meta[property='og:image']", "content"),
    ]
    .iter()
    .find_map(|(selector, attribute)| {
        first_attr(document, selector, attribute).and_then(|value| image_url(&value))
    })
    .unwrap_or_default()
}

fn genres(document: &Document) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    for link in document.select(".movie-cover a.badge[href]").iter() {
        if !link.attr("href").is_some_and(|href| href.contains("category=")) {
            continue;
        }
        let label = text_of(&link);
        if !label.is_empty() && !values.contains(&label) {
            values.push(label);
        }
    }
    values
}

fn parse_work(url: &str, html: &str) -> Result<MediaWork, String> {
    let page = work_page(url).ok_or_else(|| "Unsupported Akwam work URL".to_owned())?;
    let document = Document::from(html);
    let title = first_text(&document, &[".movie-cover h1.entry-title", "h1.entry-title"])
        .ok_or_else(|| layout_changed("detail", "a title in .movie-cover h1.entry-title"))?;
    let description = first_text(&document, &["div.widget-body > h2 > div", "div.widget-body > h2"])
        .or_else(|| {
            first_attr(&document, "meta[property='og:description']", "content")
                .map(|value| clean_text(&value))
        })
        .unwrap_or_default();
    Ok(MediaWork {
        id: work_id_of(&page),
        provider: AKWAM_PROVIDER_ID.to_owned(),
        kind: if page.kind == PageKind::Series {
            MediaKind::Series
        } else {
            MediaKind::Movie
        },
        title,
        url: page.url.to_string(),
        image: poster(&document),
        description,
        genres: genres(&document),
    })
}

/// The part of an episode label after "حلقة N :", without the repeated
/// "مسلسل <series title>" prefix: "Exsuscito الاخيرة", "العاشرة".
fn episode_subtitle(label: &str, series_title: &str) -> String {
    let rest = label.split_once(':').map_or("", |(_, rest)| rest).trim();
    let rest = rest.strip_prefix("مسلسل").map_or(rest, str::trim_start);
    clean_text(rest.strip_prefix(series_title).unwrap_or(rest))
}

/// Episodes in a season page's `#series-episodes` block, oldest first.
fn season_episodes(document: &Document, work_id: &str, series_title: &str, season: u32) -> Vec<Episode> {
    let season_id = format!("{work_id}:season:{season}");
    let mut episodes: Vec<Episode> = Vec::new();
    for link in document.select("#series-episodes h2 a[href]").iter() {
        let Some(page) = link
            .attr("href")
            .and_then(|href| parse_page(&href))
            .filter(|page| page.kind == PageKind::Episode)
        else {
            continue;
        };
        if episodes.iter().any(|episode| episode.url == page.url.as_str()) {
            continue;
        }
        let label = text_of(&link);
        let number = episode_number(&label, page.url.as_str());
        let id = match number {
            Some(number) => format!("{season_id}:episode:{number}"),
            None => format!("{AKWAM_PROVIDER_ID}:episode:{}", page.id),
        };
        if episodes.iter().any(|episode| episode.id == id) {
            continue;
        }
        let subtitle = episode_subtitle(&label, series_title);
        let name = match (number, subtitle.is_empty()) {
            (Some(number), true) => format!("الحلقة {number}"),
            (Some(number), false) => format!("الحلقة {number} - {subtitle}"),
            (None, _) => label,
        };
        episodes.push(Episode {
            id,
            number: number.unwrap_or(0),
            name,
            url: page.url.to_string(),
            season_id: Some(season_id.clone()),
            season_number: Some(season),
            season_title: Some(format!("Season {season}")),
        });
    }
    // Unnumbered episodes keep page order (newest first) at the end.
    episodes.reverse();
    episodes.sort_by_key(|episode| if episode.number == 0 { u32::MAX } else { episode.number });
    episodes
}

fn parse_detail(url: &str, html: &str) -> Result<Anime, String> {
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
            let document = Document::from(html);
            if !document.select("#series-episodes").exists() {
                return Err(layout_changed("series detail", "a #series-episodes block"));
            }
            let season = season_number(&work.title);
            let episodes = season_episodes(&document, &work.id, &work.title, season);
            let seasons = if episodes.is_empty() {
                Vec::new()
            } else {
                vec![Season {
                    id: format!("{}:season:{season}", work.id),
                    number: season,
                    title: format!("Season {season}"),
                    episodes: episodes.clone(),
                }]
            };
            (episodes, seasons, None)
        }
        MediaKind::Anime => return Err("Akwam does not serve an anime catalog".to_owned()),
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

/// The season page an episode page belongs to (its breadcrumb).
fn parent_series(html: &str) -> Option<Page> {
    let document = Document::from(html);
    document
        .select("ol.breadcrumb a[href], h1 a[href]")
        .iter()
        .filter_map(|link| link.attr("href").and_then(|href| parse_page(&href)))
        .find(|page| page.kind == PageKind::Series)
}

/// The watch pages a movie or episode page links (`a.link-show`), in page
/// order, for that same title.
fn watch_links(html: &str, page_id: u64) -> Vec<reqwest::Url> {
    let document = Document::from(html);
    let mut links: Vec<reqwest::Url> = Vec::new();
    for link in document.select("a.link-show[href]").iter() {
        let Some(watch) = link
            .attr("href")
            .and_then(|href| parse_page(&href))
            .filter(|watch| watch.kind == PageKind::Watch && watch.id == page_id)
        else {
            continue;
        };
        if !links.contains(&watch.url) {
            links.push(watch.url);
        }
    }
    links
}

/// One `<source>` of a watch page's player.
#[derive(Debug, Clone, PartialEq, Eq)]
struct MediaFile {
    url: reqwest::Url,
    resolution: Option<u32>,
}

/// The direct MP4 files in a watch page's `<video>`, best quality first, and
/// the player poster.
fn parse_watch_page(html: &str) -> Result<(Vec<MediaFile>, String), String> {
    let document = Document::from(html);
    let video = document.select("video#player, video").first();
    if !video.exists() {
        return Err(layout_changed("playback", "a <video> player with <source> files"));
    }
    let mut files: Vec<MediaFile> = Vec::new();
    let mut rejected = 0usize;
    for source in video.select("source[src]").iter() {
        let Some(src) = source.attr("src") else {
            continue;
        };
        let mime = source
            .attr("type")
            .map(|value| value.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let Some(url) = direct_url(&src) else {
            rejected += 1;
            continue;
        };
        if !(mime == "video/mp4" || (mime.is_empty() && url.path().to_ascii_lowercase().ends_with(".mp4"))) {
            rejected += 1;
            continue;
        }
        if files.iter().any(|file| file.url == url) {
            continue;
        }
        let resolution = source
            .attr("size")
            .and_then(|value| leading_number(&value))
            .filter(|value| (100..=4320).contains(value))
            .or_else(|| quality_from_name(url.path()));
        files.push(MediaFile { url, resolution });
    }
    if files.is_empty() {
        return Err(if rejected > 0 {
            "Akwam playback exposed no valid HTTPS MP4 files.".to_owned()
        } else {
            layout_changed("playback", "<source> files in the <video> player")
        });
    }
    files.sort_by_key(|file| std::cmp::Reverse(file.resolution.unwrap_or(0)));
    let poster = video
        .attr("poster")
        .and_then(|value| image_url(&value))
        .or_else(|| {
            first_attr(&document, "meta[property='og:image']", "content")
                .and_then(|value| image_url(&value))
        })
        .unwrap_or_default();
    Ok((files, poster))
}

fn direct_sources(files: Vec<MediaFile>) -> Vec<Source> {
    let mut labels: Vec<String> = Vec::new();
    files
        .into_iter()
        .map(|file| {
            let base = file
                .resolution
                .map_or_else(|| "MP4".to_owned(), |resolution| format!("{resolution}p"));
            let repeats = labels.iter().filter(|label| **label == base).count();
            labels.push(base.clone());
            let label = if repeats == 0 {
                base
            } else {
                format!("{base} ({})", repeats + 1)
            };
            let host = file.url.host_str().unwrap_or_default().to_owned();
            // Akwam's file hosts send no intermediate certificate. WebView2
            // completes the chain, Android's WebView does not, so every file
            // plays through the `stream` protocol, whose client carries that
            // intermediate (src-tauri/certs/).
            crate::providers::embeds::grant(&file.url, &format!("https://{HOST}/"));
            Source {
                label: label.clone(),
                res: file.resolution,
                premium: false,
                src: file.url.to_string(),
                provider_id: AKWAM_PROVIDER_ID.to_owned(),
                server_id: host,
                server_name: format!("Akwam {label}"),
                target: PlaybackTarget::Direct {
                    url: file.url.to_string(),
                },
                mime: Some("video/mp4".to_owned()),
                headers: BTreeMap::new(),
                referer: None,
                subtitles: Vec::new(),
                audio_tracks: Vec::new(),
                transcript: None,
                proxied: true,
            }
        })
        .collect()
}

fn offers_from_sources(sources: Vec<Source>) -> Vec<PlaybackOffer> {
    sources
        .into_iter()
        .map(|source| PlaybackOffer {
            label: source.label,
            resolution: source.res,
            server: Some(source.server_id),
            embed: matches!(source.target, PlaybackTarget::Embed { .. }),
            url: source.src,
            mime: source.mime,
            headers: source.headers,
            referer: source.referer,
            subtitles: source.subtitles,
            audio_tracks: source.audio_tracks,
            transcript: source.transcript,
        })
        .collect()
}

fn listing_path(kind: &str, page: u32, genre: Option<&str>) -> Result<String, String> {
    if !matches!(kind, "movies" | "series") {
        return Err("Unsupported Akwam catalog type".to_owned());
    }
    let mut query: Vec<String> = Vec::new();
    if let Some(genre) = genre.map(str::trim).filter(|value| !value.is_empty()) {
        if !GENRES.iter().any(|(value, _)| *value == genre) {
            return Err("Unsupported Akwam genre filter".to_owned());
        }
        query.push(format!("category={genre}"));
    }
    if page > 1 {
        query.push(format!("page={page}"));
    }
    Ok(if query.is_empty() {
        format!("/{kind}")
    } else {
        format!("/{kind}?{}", query.join("&"))
    })
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/// GETs an Akwam page, retrying once when the connection itself failed (the
/// site drops some connections at random). HTTP errors are not retried.
async fn get_url(url: &reqwest::Url) -> Result<String, String> {
    match SITE.get(url).await {
        Err(error) if error.starts_with("Akwam request failed: ") => SITE.get(url).await,
        result => result,
    }
}

async fn get_path(path: &str) -> Result<String, String> {
    let url = site_url(path).ok_or_else(|| "Unsupported Akwam request URL".to_owned())?;
    get_url(&url).await
}

/// Akwam answers a title or episode URL without its slug with a 301 to the
/// slugged one. The shared client never follows redirects, so the one hop is
/// resolved here, and only to the same page on [`HOST`].
async fn canonical_page(page: Page) -> Result<Page, String> {
    if page.has_slug || page.kind == PageKind::Watch {
        return Ok(page);
    }
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> = std::sync::OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(crate::providers::site::UA)
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let response = client
        .get(page.url.clone())
        .send()
        .await
        .map_err(|error| format!("Akwam request failed: {error}"))?;
    if !response.status().is_redirection() {
        // Already canonical (or an error the page fetch will report).
        return Ok(page);
    }
    let location = response
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|value| std::str::from_utf8(value.as_bytes()).ok())
        .and_then(|value| page.url.join(value).ok())
        .and_then(|url| parse_page(url.as_str()))
        .filter(|target| target.kind == page.kind && target.id == page.id && target.has_slug);
    location.ok_or_else(|| "Akwam redirected the page somewhere unexpected".to_owned())
}

async fn fetch_page(page: Page) -> Result<(Page, String), String> {
    let page = canonical_page(page).await?;
    let html = get_url(&page.url).await?;
    Ok((page, html))
}

async fn fetch_search(query: &str) -> Result<Vec<Card>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("Akwam search query is too long".to_owned());
    }
    let pages = search_paths(query)
        .into_iter()
        .map(|path| async move { parse_cards(&get_path(&path).await?, "search") })
        .collect();
    join_search_pages(crate::providers::arabseed::parallel(pages).await)
}

/// Akwam finds any one word of a search and lists the newest first, so a
/// title of several words can be two pages down, under titles that share a
/// single word with it ("زهرة الثالوث" starts on page 2). The command ranks
/// what the pages bring.
const SEARCH_PAGES: u32 = 3;

fn search_paths(query: &str) -> Vec<String> {
    let first = format!("/search?q={}", urlencoding::encode(query));
    let pages = if query.split_whitespace().nth(1).is_some() { SEARCH_PAGES } else { 1 };
    std::iter::once(first.clone())
        .chain((2..=pages).map(|page| format!("{first}&page={page}")))
        .collect()
}

/// One list of the pages that answered. The first page has to: an error there
/// is the site's, while a later page may only not exist.
fn join_search_pages(pages: Vec<Option<Result<Vec<Card>, String>>>) -> Result<Vec<Card>, String> {
    let mut pages = pages.into_iter();
    let mut cards = pages.next().flatten().unwrap_or_else(|| Err("Akwam search stopped early".to_owned()))?;
    for card in pages.flatten().flatten().flatten() {
        if !cards.iter().any(|known| known.url == card.url) {
            cards.push(card);
        }
    }
    Ok(cards)
}

async fn fetch_home() -> Result<Home, String> {
    let movies_path = listing_path("movies", 1, None)?;
    let series_path = listing_path("series", 1, None)?;
    let (movies, series) = tokio::join!(get_path(&movies_path), get_path(&series_path));
    let movies = parse_cards(&movies?, "home movies")?;
    let series = parse_cards(&series?, "home series")?;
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
        return Err("Akwam home returned no titles".to_owned());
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
) -> Result<BrowseResult, String> {
    let types: &[&str] = match catalog_type.as_deref() {
        Some("movies") => &["movies"],
        Some("series") => &["series"],
        None | Some("") => &["movies", "series"],
        Some(_) => return Err("Unsupported Akwam catalog type".to_owned()),
    };
    let mut items: Vec<Card> = Vec::new();
    for kind in types {
        let html = match get_path(&listing_path(kind, page.max(1), genre.as_deref())?).await {
            // The page after the last one of this list; the other list may
            // still go on.
            Err(error) if page > 1 && error.contains("HTTP 404") => continue,
            found => found?,
        };
        for card in parse_cards(&html, "category")? {
            if !items.iter().any(|existing| existing.url == card.url) {
                items.push(card);
            }
        }
    }
    Ok(BrowseResult {
        items,
        sort_options: Vec::new(),
        selected_sort: None,
        ascending: None,
    })
}

/// A movie or series page, or an episode page standing for its season.
async fn fetch_work_page(url: &str) -> Result<(Page, String), String> {
    let page = parse_page(url).ok_or_else(|| "Unsupported Akwam work URL".to_owned())?;
    match page.kind {
        PageKind::Movie | PageKind::Series => fetch_page(page).await,
        PageKind::Episode => {
            let (_, html) = fetch_page(page).await?;
            let series = parent_series(&html)
                .ok_or_else(|| layout_changed("episode", "a breadcrumb link to its series"))?;
            fetch_page(series).await
        }
        PageKind::Watch => Err("Unsupported Akwam work URL".to_owned()),
    }
}

async fn fetch_detail(url: &str) -> Result<Anime, String> {
    let (page, html) = fetch_work_page(url).await?;
    parse_detail(page.url.as_str(), &html)
}

async fn fetch_work(url: &str) -> Result<MediaWork, String> {
    let (page, html) = fetch_work_page(url).await?;
    parse_work(page.url.as_str(), &html)
}

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    let page = parse_page(url).ok_or_else(|| "Unsupported Akwam playback URL".to_owned())?;
    let watch_pages = match page.kind {
        PageKind::Watch => vec![page.url],
        PageKind::Movie | PageKind::Episode => {
            let (page, html) = fetch_page(page).await?;
            let links = watch_links(&html, page.id);
            if links.is_empty() {
                return Err(layout_changed("playback", "a.link-show links to /watch/ pages"));
            }
            links
        }
        PageKind::Series => {
            return Err("Akwam series pages do not play; choose an episode".to_owned())
        }
    };
    let mut last_error = String::new();
    for watch in watch_pages.iter().take(MAX_WATCH_PAGES) {
        match get_url(watch).await.and_then(|html| parse_watch_page(&html)) {
            Ok((files, poster)) => {
                return Ok(EpisodeData {
                    sources: direct_sources(files),
                    poster,
                    thumbs: String::new(),
                    thumbnail_page: String::new(),
                    transcript: None,
                })
            }
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

async fn fetch_image(url: &str) -> Result<super::ImageData, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "Unsupported Akwam image URL".to_owned())?;
    if !(parsed.path().starts_with("/thumb/") || parsed.path().starts_with("/uploads/")) {
        return Err("Unsupported Akwam image URL".to_owned());
    }
    SITE.image(url).await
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
        return Err("Akwam series returned no episodes".to_owned());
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

pub struct AkwamAdapter;

impl ProviderAdapter for AkwamAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: AKWAM_PROVIDER_ID.to_owned(),
            name: SITE.name.to_owned(),
            capabilities: CAPABILITIES,
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { get_path(&listing_path("movies", 1, None)?).await.map(|_| ()) })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(fetch_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, BrowseFilterOptions> {
        Box::pin(async {
            Ok(BrowseFilterOptions {
                genres: GENRES
                    .iter()
                    .map(|(value, label)| BrowseFilterOption {
                        value: (*value).to_owned(),
                        label: genre_label(value).unwrap_or(label).to_owned(),
                    })
                    .collect(),
                types: vec![
                    BrowseFilterOption {
                        value: "movies".to_owned(),
                        label: "Movies".to_owned(),
                    },
                    BrowseFilterOption {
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
    ) -> AdapterFuture<'_, BrowseResult> {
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
        SITE.owns_image_host(host)
    }

    fn work(&self, url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async move { fetch_work(&url).await.map(Some) })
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

    const MOVIES: &str = include_str!("../../tests/fixtures/akwam/movies.html");
    const SERIES_LISTING: &str = include_str!("../../tests/fixtures/akwam/series-listing.html");
    const SEARCH: &str = include_str!("../../tests/fixtures/akwam/search.html");
    const SEARCH_EMPTY: &str = include_str!("../../tests/fixtures/akwam/search-empty.html");
    const MOVIE: &str = include_str!("../../tests/fixtures/akwam/movie.html");
    const SERIES: &str = include_str!("../../tests/fixtures/akwam/series.html");
    const EPISODE: &str = include_str!("../../tests/fixtures/akwam/episode.html");
    const WATCH: &str = include_str!("../../tests/fixtures/akwam/watch.html");
    const WATCH_EPISODE: &str = include_str!("../../tests/fixtures/akwam/watch-episode.html");

    const MOVIE_URL: &str = "https://akwam.ss/movie/11807/snatchers";
    const SERIES_URL: &str = "https://akwam.ss/series/1178/ray-donovan-%D8%A7%D9%84%D9%85%D9%88%D8%B3%D9%85-%D8%A7%D9%84%D8%AB%D8%A7%D9%84%D8%AB";
    const EPISODE_URL: &str = "https://akwam.ss/episode/18668/ray-donovan-%D8%A7%D9%84%D9%85%D9%88%D8%B3%D9%85-%D8%A7%D9%84%D8%AB%D8%A7%D9%84%D8%AB/%D8%A7%D9%84%D8%AD%D9%84%D9%82%D8%A9-12";

    fn detail_error(result: Result<Anime, String>) -> String {
        match result {
            Ok(detail) => panic!("unexpectedly parsed {}", detail.work.url),
            Err(error) => error,
        }
    }

    #[test]
    fn movie_listing_cards_keep_canonical_urls_and_lazy_posters() {
        let cards = parse_cards(MOVIES, "category").expect("listing parses");
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].name, "Snatchers");
        assert_eq!(cards[0].url, MOVIE_URL);
        assert_eq!(
            cards[0].image,
            "https://img-akwam.dl365s.com/thumb/178x260/uploads/Jp8Ns.jpg"
        );
        assert!(cards.iter().all(|card| card.episode.is_none()));
        assert!(cards.iter().all(|card| work_page(&card.url).is_some_and(|page| page.kind == PageKind::Movie)));
        assert!(cards.iter().all(|card| !card.image.contains("placeholder")));
    }

    #[test]
    fn series_listing_cards_are_series_works() {
        let cards = parse_cards(SERIES_LISTING, "category").expect("series listing parses");
        assert_eq!(cards.len(), 2);
        assert!(cards[0].url.starts_with("https://akwam.ss/series/5532/"));
        assert_eq!(work_id_of(&work_page(&cards[0].url).unwrap()), "akwam:series:5532");
        assert!(!cards[0].image.is_empty());
    }

    #[test]
    fn search_keeps_movies_and_series_but_skips_shows() {
        let results = parse_cards(SEARCH, "search").expect("search parses");
        assert_eq!(results.len(), 3, "{:?}", results.iter().map(|c| &c.url).collect::<Vec<_>>());
        assert!(results.iter().all(|card| !card.url.contains("/shows/")));
        assert!(results.iter().all(|card| card.name.to_lowercase().contains("batman")));
        assert!(parse_cards(SEARCH_EMPTY, "search").expect("empty search parses").is_empty());
    }

    #[test]
    fn a_search_of_several_words_reads_the_next_pages_too() {
        assert_eq!(search_paths("batman"), ["/search?q=batman"]);
        assert_eq!(
            search_paths("one piece"),
            ["/search?q=one%20piece", "/search?q=one%20piece&page=2", "/search?q=one%20piece&page=3"]
        );

        let card = |id: u32| Card {
            name: format!("Title {id}"),
            url: format!("https://akwam.ss/series/{id}/title"),
            image: String::new(),
            episode: None,
        };
        let joined = join_search_pages(vec![
            Some(Ok(vec![card(1), card(2)])),
            Some(Ok(vec![card(2), card(3)])),
            Some(Err("HTTP 500".to_owned())),
        ])
        .expect("the first page answered");
        assert_eq!(joined.iter().map(|card| card.name.as_str()).collect::<Vec<_>>(), ["Title 1", "Title 2", "Title 3"]);

        assert!(join_search_pages(vec![Some(Err("HTTP 500".to_owned())), Some(Ok(vec![card(1)]))]).is_err());
        assert!(join_search_pages(vec![None]).is_err());
    }

    #[test]
    fn missing_or_changed_listings_are_a_layout_change() {
        let error = parse_cards("<html><body><p>new</p></body></html>", "search").unwrap_err();
        assert!(error.contains("layout changed"), "{error}");
        let error = parse_cards(
            r#"<div class="widget" data-grid="6"><div class="widget-body row"><div class="entry-box"><p>x</p></div></div></div>"#,
            "category",
        )
        .unwrap_err();
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn genre_filters_match_the_listing_page() {
        let document = Document::from(MOVIES);
        let options: Vec<(String, String)> = document
            .select("select[name='category'] option")
            .iter()
            .filter_map(|option| {
                let value = option.attr("value")?.to_string();
                (value != "0").then(|| (value, text_of(&option)))
            })
            .collect();
        let expected: Vec<(String, String)> = GENRES
            .iter()
            .map(|(value, label)| ((*value).to_owned(), (*label).to_owned()))
            .collect();
        assert_eq!(options, expected);
        assert!(GENRES.iter().all(|(value, _)| genre_label(value).is_some()), "every genre has an English name");
    }

    #[test]
    fn listing_paths_page_and_filter() {
        assert_eq!(listing_path("movies", 1, None).unwrap(), "/movies");
        assert_eq!(listing_path("series", 3, None).unwrap(), "/series?page=3");
        assert_eq!(listing_path("movies", 2, Some("22")).unwrap(), "/movies?category=22&page=2");
        assert_eq!(listing_path("series", 1, Some(" 30 ")).unwrap(), "/series?category=30");
        assert!(listing_path("anime", 1, None).is_err());
        assert!(listing_path("movies", 1, Some("999")).is_err());
        assert!(listing_path("movies", 1, Some("22&x=1")).is_err());
    }

    #[test]
    fn movie_detail_maps_metadata_and_one_playback_item() {
        let detail = parse_detail(MOVIE_URL, MOVIE).expect("movie parses");
        assert_eq!(detail.work.id, "akwam:movie:11807");
        assert_eq!(detail.work.provider, AKWAM_PROVIDER_ID);
        assert_eq!(detail.work.kind, MediaKind::Movie);
        assert_eq!(detail.work.title, "Snatchers");
        assert_eq!(detail.work.genres, vec!["كوميدي", "اثارة"]);
        assert_eq!(
            detail.work.image,
            "https://img-akwam.dl365s.com/thumb/260x380/uploads/Jp8Ns.jpg"
        );
        assert!(detail.work.description.starts_with("فيلم Snatchers يقدم"), "{}", detail.work.description);
        let item = detail.playback_item.expect("movie has an item");
        assert_eq!(item.id, "akwam:movie:11807:movie");
        assert_eq!(item.url, MOVIE_URL);
        assert!(detail.episodes.is_empty() && detail.seasons.is_empty());
    }

    #[test]
    fn movie_pages_link_their_watch_pages() {
        let links = watch_links(MOVIE, 11807);
        assert_eq!(
            links.iter().map(reqwest::Url::as_str).collect::<Vec<_>>(),
            vec![
                "https://akwam.ss/watch/186809/11807/snatchers",
                "https://akwam.ss/watch/186810/11807/snatchers"
            ]
        );
        assert!(watch_links(MOVIE, 1).is_empty(), "watch links of another title are ignored");
    }

    #[test]
    fn series_detail_is_one_season_with_numbered_episodes() {
        let detail = parse_detail(SERIES_URL, SERIES).expect("series parses");
        assert_eq!(detail.work.id, "akwam:series:1178");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert_eq!(detail.work.title, "Ray Donovan الموسم الثالث");
        assert!(!detail.work.image.is_empty());
        assert!(detail.playback_item.is_none());
        let numbers: Vec<u32> = detail.episodes.iter().map(|episode| episode.number).collect();
        assert_eq!(numbers, vec![10, 11, 12]);
        assert_eq!(detail.episodes[0].id, "akwam:series:1178:season:3:episode:10");
        assert_eq!(detail.episodes[2].name, "الحلقة 12 - Exsuscito الاخيرة");
        assert_eq!(detail.episodes[2].url, EPISODE_URL);
        assert!(detail.episodes.iter().all(|episode| episode.season_number == Some(3)));
        assert_eq!(detail.seasons.len(), 1);
        assert_eq!(detail.seasons[0].id, "akwam:series:1178:season:3");
        assert_eq!(detail.seasons[0].episodes.len(), 3);
        // Related series in "المزيد" are not episodes.
        assert!(detail.episodes.iter().all(|episode| episode.url.contains("/episode/18")));
    }

    #[test]
    fn series_pages_without_an_episode_block_are_a_layout_change() {
        let html = SERIES.replace("series-episodes", "renamed-block");
        let error = detail_error(parse_detail(SERIES_URL, &html));
        assert!(error.contains("layout changed"), "{error}");
        let error = detail_error(parse_detail(MOVIE_URL, "<h1 class='entry-title'> </h1>"));
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn episode_pages_point_to_their_series_and_watch_page() {
        let series = parent_series(EPISODE).expect("episode links its series");
        assert_eq!(series.kind, PageKind::Series);
        assert_eq!(series.id, 1178);
        let links = watch_links(EPISODE, 18668);
        assert_eq!(links.len(), 1);
        assert!(links[0].as_str().starts_with("https://akwam.ss/watch/39185/18668/"));
    }

    #[test]
    fn watch_pages_yield_direct_mp4_sources_best_first() {
        let (files, poster) = parse_watch_page(WATCH).expect("watch page parses");
        assert_eq!(poster, "https://img-akwam.dl365s.com/thumb/720x400/uploads/oELCN.jpg");
        let sources = direct_sources(files);
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].label, "720p");
        assert_eq!(sources[0].res, Some(720));
        assert_eq!(sources[1].label, "480p");
        assert!(sources[0].src.ends_with("Resident.Evil.2026.2026.720p.AMZN.WEB-DL.mp4"));
        assert_eq!(sources[0].server_id, "s203d1.dl365s.com");
        for source in &sources {
            assert!(matches!(&source.target, PlaybackTarget::Direct { url } if *url == source.src));
            assert_eq!(source.mime.as_deref(), Some("video/mp4"));
            assert!(source.proxied, "played through the stream protocol");
            assert!(source.referer.is_none() && source.headers.is_empty());
            assert_eq!(source.provider_id, AKWAM_PROVIDER_ID);
        }
        let offers = offers_from_sources(sources);
        assert_eq!(offers[0].resolution, Some(720));
        assert!(offers.iter().all(|offer| !offer.embed));
        assert_eq!(offers[1].server.as_deref(), Some("s204d1.dl365s.com"));

        let (files, _) = parse_watch_page(WATCH_EPISODE).expect("episode watch page parses");
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].resolution, Some(720));
    }

    #[test]
    fn same_quality_files_get_distinct_labels() {
        let html = r#"<video id="player">
            <source src="https://s204d1.dl365s.com/download/1/a/Name.2025.mp4" type="video/mp4" size="720"/>
            <source src="https://s203d1.dl365s.com/download/1/b/Name.2025.720p.mp4" type="video/mp4" size="720"/>
            <source src="https://s1.dl365s.com/download/1/c/Name.2025.1080p.mp4" type="video/mp4"/>
        </video>"#;
        let (files, _) = parse_watch_page(html).unwrap();
        let labels: Vec<String> = direct_sources(files).into_iter().map(|source| source.label).collect();
        assert_eq!(labels, vec!["1080p", "720p", "720p (2)"]);
    }

    #[test]
    fn watch_pages_reject_unsafe_files_and_missing_players() {
        let error = parse_watch_page("<p>no player</p>").unwrap_err();
        assert!(error.contains("layout changed"), "{error}");
        for src in [
            "http://s1.dl365s.com/a.mp4",
            "https://127.0.0.1/a.mp4",
            "https://[::1]/a.mp4",
            "https://localhost/a.mp4",
            "https://s1.dl365s.com:8443/a.mp4",
            "https://user@s1.dl365s.com/a.mp4",
            "https://intranet/a.mp4",
            "javascript:alert(1)",
        ] {
            let html = format!(r#"<video><source src="{src}" type="video/mp4" size="720"/></video>"#);
            let error = parse_watch_page(&html).unwrap_err();
            assert!(error.contains("no valid HTTPS MP4"), "{src}: {error}");
        }
        let error = parse_watch_page(
            r#"<video><source src="https://s1.dl365s.com/a.m3u8" type="application/x-mpegURL"/></video>"#,
        )
        .unwrap_err();
        assert!(error.contains("no valid HTTPS MP4"), "{error}");
    }

    #[test]
    fn urls_are_canonical_and_reject_lookalikes() {
        let page = parse_page("https://old.akwam.ss/movie/11807/snatchers/").unwrap();
        assert_eq!(page.url.as_str(), MOVIE_URL);
        assert!(page.has_slug);
        let page = parse_page("https://www.akwam.ss/series/6020").unwrap();
        assert_eq!(page.url.as_str(), "https://akwam.ss/series/6020");
        assert!(!page.has_slug);
        assert_eq!(work_id_of(&page), "akwam:series:6020");
        let page = parse_page("/episode/18668").unwrap();
        assert_eq!((page.kind, page.id), (PageKind::Episode, 18668));
        let page = parse_page("https://akwam.ss/watch/39185/18668/a/b").unwrap();
        assert_eq!((page.kind, page.id, page.watch_id), (PageKind::Watch, 18668, Some(39185)));
        assert!(parse_page("https://akwam.ss/watch/186809/11807").is_some());
        assert!(parse_page("https://akwam.ss/series/1178/رحلة").is_some_and(|page| page.url.as_str().starts_with("https://akwam.ss/series/1178/%D8")));
        assert!(work_page(EPISODE_URL).is_none());

        for url in [
            "https://akwam.ss/",
            "https://akwam.ss/movies",
            "https://akwam.ss/movies?page=2",
            "https://akwam.ss/movie/11807/snatchers?x=1",
            "https://akwam.ss/movie/abc/snatchers",
            "https://akwam.ss/movie/0",
            "https://akwam.ss/movie/11807/a/b",
            "https://akwam.ss/shows/1349/batman-bill",
            "https://akwam.ss/download/186809/11807/snatchers",
            "https://akwam.ss/watch/186809",
            "http://akwam.ss/movie/11807/snatchers",
            "https://akwam.ss:8443/movie/11807",
            "https://user@akwam.ss/movie/11807",
            "https://akwam.ss/movie/11807#x",
            "https://akwam.ss.evil.example/movie/11807",
            "https://evil-akwam.ss/movie/11807",
            "https://akoam.net/movie/11807",
        ] {
            assert!(parse_page(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn accepted_page_shapes_match_the_webview_identity_rules() {
        assert_eq!(parse_page("https://akwam.ss/movie/11807/snatchers").unwrap().kind, PageKind::Movie);
        assert_eq!(parse_page("https://akwam.ss/series/1178/ray-donovan").unwrap().kind, PageKind::Series);
        assert_eq!(parse_page("https://akwam.ss/episode/107015/show/episode-1").unwrap().kind, PageKind::Episode);
        let watch = parse_page("https://akwam.ss/watch/186809/107015/show/episode-1").unwrap();
        assert_eq!(watch.kind, PageKind::Watch);
        assert_eq!(watch.watch_id, Some(186809));
        assert_eq!(watch.id, 107015);

        for url in [
            "https://akwam.ss/movie/11807/one/two",
            "https://akwam.ss/series/1178/one/two",
            "https://akwam.ss/episode/107015/one/two/three",
            "https://akwam.ss/watch/186809/107015/one/two/three",
            "https://akwam.ss/MOVIE/11807/slug",
        ] {
            assert!(parse_page(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn numbers_and_seasons_come_from_labels_and_titles() {
        assert_eq!(episode_number("حلقة 12 : مسلسل X", "https://akwam.ss/episode/1"), Some(12));
        assert_eq!(episode_number("حلقة ٤ :", "https://akwam.ss/episode/1"), Some(4));
        assert_eq!(episode_number("", EPISODE_URL), Some(12));
        assert_eq!(episode_number("خاصة", "https://akwam.ss/episode/1/x/y"), None);
        assert_eq!(season_number("Ray Donovan الموسم الثالث"), 3);
        assert_eq!(season_number("X الموسم الثاني عشر"), 12);
        assert_eq!(season_number("X الموسم الحادي عشر"), 11);
        assert_eq!(season_number("X الموسم 4"), 4);
        assert_eq!(season_number("رحلة لاكشمي الموسم السابع مدبلج"), 7);
        assert_eq!(season_number("Friends"), 1);
        assert_eq!(quality_from_name("/a/Name.2026.1080p.WEB.mp4"), Some(1080));
    }

    #[test]
    fn images_are_limited_to_the_poster_host() {
        assert!(AkwamAdapter.owns_image_host("img-akwam.dl365s.com"));
        assert!(!AkwamAdapter.owns_image_host("s204d1.dl365s.com"));
        assert!(!AkwamAdapter.owns_image_host("akwam.ss"));
        assert_eq!(image_url("https://evil.example/thumb/a.jpg"), None);
    }

    #[test]
    fn entry_reports_akwam_capabilities() {
        let entry = AkwamAdapter.entry();
        assert_eq!(entry.id, AKWAM_PROVIDER_ID);
        assert_eq!(entry.name, "Akwam");
        assert!(entry.capabilities.movies && entry.capabilities.series && entry.capabilities.servers);
        assert!(!entry.capabilities.anime && !entry.capabilities.subtitles && !entry.capabilities.embeds);
        if std::env::var(ENABLE_FLAG).is_err() {
            assert!(provider_enabled());
        }
    }

    /// Plays the first chunk of each file through the `stream` protocol,
    /// which is how the app loads them. The file hosts drop some connections
    /// at random, so one playable file is enough.
    async fn assert_some_range_playable(sources: &[&Source]) {
        let mut playable = 0;
        for source in sources {
            assert!(source.proxied, "{} is not played through the stream protocol", source.src);
            let request = tauri::http::Request::builder()
                .uri(format!("http://stream.localhost/{}", urlencoding::encode(&source.src)))
                .header("range", "bytes=0-")
                .body(Vec::new())
                .unwrap();
            let response = crate::providers::embeds::stream_protocol_response(request).await;
            eprintln!("  stream {} -> HTTP {}", source.server_id, response.status());
            if response.status() == 206 {
                playable += 1;
            } else {
                eprintln!("    {}", String::from_utf8_lossy(response.body()));
            }
        }
        assert!(playable > 0, "no source played through the stream protocol");
    }

    #[tokio::test]
    #[ignore = "requires live akwam.ss"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        let movies = &home.rails.iter().find(|rail| rail.title == "Movies").expect("Movies rail").items;
        eprintln!("home: {} movies", movies.len());
        assert!(movies.len() >= 10, "only {} movie cards", movies.len());
        assert!(movies.iter().all(|card| !card.image.is_empty()));

        let movie = fetch_detail(&movies[0].url).await.expect("live movie parses");
        eprintln!("movie: {} {} genres={:?}", movie.work.id, movie.work.title, movie.work.genres);
        assert_eq!(movie.work.kind, MediaKind::Movie);
        assert!(!movie.work.image.is_empty());
        let item = movie.playback_item.expect("movie item");
        let playback = fetch_episode(&item.url).await.expect("live movie sources");
        for source in &playback.sources {
            eprintln!("  movie source {} {}", source.label, source.src);
        }
        assert!(playback
            .sources
            .iter()
            .any(|source| matches!(source.target, PlaybackTarget::Direct { .. }) && source.mime.as_deref() == Some("video/mp4")));

        let series_card = &home.rails.iter().find(|rail| rail.title == "Series").expect("Series rail").items[0];
        let series = fetch_detail(&series_card.url).await.expect("live series parses");
        eprintln!(
            "series: {} {} seasons={} episodes={}",
            series.work.id,
            series.work.title,
            series.seasons.len(),
            series.episodes.len()
        );
        assert_eq!(series.work.kind, MediaKind::Series);
        assert!(!series.episodes.is_empty());
        let episode = fetch_episode(&series.episodes[0].url).await.expect("live episode sources");
        eprintln!("  episode {} -> {} sources", series.episodes[0].id, episode.sources.len());
        assert!(!episode.sources.is_empty());
        let all: Vec<&Source> = playback.sources.iter().chain(episode.sources.iter()).collect();
        assert_some_range_playable(&all).await;

        // A slugless URL resolves through the site's same-host redirect.
        let slugless = format!("https://akwam.ss/movie/{}", work_page(&movies[0].url).unwrap().id);
        assert_eq!(fetch_work(&slugless).await.expect("slugless movie").url, movie.work.url);

        let results = fetch_search("batman").await.expect("live search parses");
        eprintln!("search: {} results", results.len());
        assert!(!results.is_empty());
        let buried = fetch_search("زهرة الثالوث").await.expect("search of two words");
        assert!(buried.iter().any(|card| card.name.contains("الثالوث")), "the title is found below the first page");
        assert!(fetch_search("zzqqxxnotfound").await.expect("empty search").is_empty());
        assert!(!fetch_browse(2, Some("22".to_owned()), Some("movies".to_owned()))
            .await
            .expect("live filtered page 2")
            .items
            .is_empty());
    }
}
