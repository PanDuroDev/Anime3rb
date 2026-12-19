//! ArabSeed (myseed.tv; arabseed.ink and asd.homes redirect there) provider
//! adapter.
//!
//! ArabSeed is a server-rendered WordPress site (theme `MySeed`, "ArabSeed
//! 2026"). The site map, as of December 2026:
//!
//! - the site answers on two hosts, `myseed.tv` and `myseed.sbs`, and
//!   bounces many pages from one to the other with a 301. Every URL this
//!   adapter hands out is on `myseed.tv`; requests follow redirects between
//!   the two hosts only.
//! - listings: `/category/<slug>/page/N/` and `/recently/page/N/` render
//!   `#ajax__area ul.movies__ul > li > .item__contents > a.movie__block`.
//!   Series categories list episode cards (`a.movie__block.is__episode`).
//!   `/movies/` and `/series/` are rails pages (one slider per category).
//! - search: `/find/?word=Q&type=movies|series` renders `.series__list` with
//!   movie cards or `.series__box` series cards.
//! - movies and episodes are root-level posts (`/<slug>/`); a series and each
//!   of its seasons is a term page under `/selary/<slug>/`. A season page
//!   lists the seasons (`#myseed_seasons_list li[data-url]`) and its episodes
//!   in `ul.episodes__list`, 40 at a time with an `a.myseed-more-episodes`
//!   link to `/selary/<slug>/page/N/`.
//! - playback is on `<post>/watch/`: the 480p servers are in the page as
//!   `li[data-post][data-server][data-qu][data-link]`; the other qualities
//!   come from `POST /get__quality__servers/` and each server's link from
//!   `POST /get__watch__server/`, both with the `csrf__token` the page hands
//!   to every visitor, exactly as the theme's own XHR sends it.
//! - server 0 ("MySeed direct") links to `/vids.php?t=…`, whose iframe is the
//!   site's own player at `d.myseed.tv/player-gateway.php`; that page has a
//!   plain `<video><source src=….mp4>`. The CDN refuses the file without a
//!   `d.myseed.tv` Referer, which is recorded on the source.
//! - the other servers are third-party embeds, sometimes wrapped as
//!   `m.myseed.pics/vid/?id=<base64 URL>`.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_ARABSEED_PROVIDER=0` hides
//! it. A missing container is treated as a layout change and returned as an
//! error instead of an empty result.

use crate::provider_reliability::RequestFailure;
use crate::scrape::parsing::urls::plain_https;
use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer,
    ProviderAdapter, ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::{Anime, Card, Episode, EpisodeData, Home, Rail, Season};
use dom_query::{Document, Selection};
use std::collections::BTreeMap;
use std::future::Future;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::AppHandle;

pub const ARABSEED_PROVIDER_ID: &str = "arabseed";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_ARABSEED_PROVIDER";
const BASE: &str = "https://myseed.tv";
const CANONICAL_HOST: &str = "myseed.tv";
/// The site's own video player, which holds the direct file.
const PLAYER_HOST: &str = "d.myseed.tv";
/// The CDN behind the direct server answers 403 unless the request carries
/// the player page as Referer.
const DIRECT_REFERER: &str = "https://d.myseed.tv/";
/// Referer for loading third-party embed pages, as the site's iframes do.
const EMBED_REFERER: &str = "https://myseed.tv/";

/// The site's pages and posters, through the shared website plumbing.
pub(crate) const SITE: crate::providers::site::Site = crate::providers::site::Site {
    id: ARABSEED_PROVIDER_ID,
    name: "ArabSeed",
    hosts: &["myseed.tv", "myseed.sbs"],
    image_hosts: &[
        "myseed.tv", "myseed.sbs", "www.myseed.tv", "www.myseed.sbs",
        "arabseed.ink", "www.arabseed.ink", "asd.homes", "www.asd.homes",
    ],
    max_page_bytes: 4 * 1024 * 1024,
};

/// Older and mirror domains that saved links may still hold. They all
/// redirect to the site, so their URLs are moved to `myseed.tv`.
const ALIAS_HOSTS: [&str; 7] = [
    "www.myseed.tv",
    "myseed.sbs",
    "www.myseed.sbs",
    "arabseed.ink",
    "www.arabseed.ink",
    "asd.homes",
    "www.asd.homes",
];

/// Hosts that wrap a third-party embed as `/vid/?id=<base64 URL>`.
const EMBED_WRAPPERS: [&str; 7] = [
    "m.myseed.pics",
    "m.myseed.tv",
    "m.asd.watch",
    "m.asd.pics",
    "m.asd.homes",
    "m.asd.ink",
    "m.arabseed.top",
];

/// A series page can list many seasons; each one is a page request.
const MAX_SEASONS: usize = 40;
/// Season pages list 40 episodes; this caps a season at 600.
const MAX_EPISODE_PAGES: usize = 15;
/// Page and server lookups run this many requests at a time.
const PARALLEL_REQUESTS: usize = 4;
const MAX_REDIRECTS: usize = 4;

/// ArabSeed is on unless its flag is set to a false value.
pub fn provider_enabled() -> bool {
    crate::providers::provider_flag_enabled(ENABLE_FLAG)
}

pub(crate) fn is_image_host(host: &str) -> bool {
    SITE.owns_image_host(host)
}

fn layout_changed(flow: &'static str, expected: &'static str) -> String {
    SITE.layout_changed(flow, expected)
}

async fn fetch_image(url: &str) -> Result<super::ImageData, String> {
    let parsed =
        reqwest::Url::parse(url).map_err(|_| "Unsupported ArabSeed image URL".to_owned())?;
    if !parsed.path().starts_with("/wp-content/") {
        return Err("Unsupported ArabSeed image URL".to_owned());
    }
    SITE.image(url).await
}

// --- URLs -------------------------------------------------------------------

fn decode(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_owned())
}

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn host_of(url: &reqwest::Url) -> String {
    url.host_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

/// The site writes percent escapes in lower case (`%d9%85`), while the URL
/// parser encodes raw Arabic in upper case. Ids must not depend on which one
/// a link used.
fn lower_escapes(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    let mut chars = path.chars().peekable();
    while let Some(character) = chars.next() {
        out.push(character);
        if character == '%' {
            for _ in 0..2 {
                if let Some(next) = chars.peek().copied().filter(char::is_ascii_hexdigit) {
                    out.push(next.to_ascii_lowercase());
                    chars.next();
                }
            }
        }
    }
    out
}

/// A page on one of the site's hosts, kept on the host it names (so a
/// `myseed.sbs` link is fetched there directly). Alias domains move to
/// `myseed.tv`.
fn site_page(value: &str) -> Option<reqwest::Url> {
    let value = value.trim();
    let mut parsed = reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&format!("{BASE}{value}")))
        .ok()?;
    if !plain_https(&parsed) {
        return None;
    }
    let host = host_of(&parsed);
    if !SITE.hosts.contains(&host.as_str()) {
        if !ALIAS_HOSTS.contains(&host.as_str()) {
            return None;
        }
        parsed.set_host(Some(CANONICAL_HOST)).ok()?;
    }
    Some(parsed)
}

/// The canonical `myseed.tv` form of a site URL.
fn site_url(value: &str) -> Option<reqwest::Url> {
    let mut parsed = site_page(value)?;
    if host_of(&parsed) != CANONICAL_HOST {
        parsed.set_host(Some(CANONICAL_HOST)).ok()?;
    }
    let path = lower_escapes(parsed.path());
    parsed.set_path(&path);
    Some(parsed)
}

/// Root-level paths that are listings or site pages, never posts.
const RESERVED_ROOT_SLUGS: [&str; 27] = [
    "main", "movies", "series", "recently", "trend", "orders", "myseed", "find", "search",
    "category", "genre", "release-year", "quality", "country", "selary", "page", "watch",
    "download", "feed", "tag", "author", "actor", "actors", "wp-content", "wp-admin",
    "wp-json", "videojs",
];

/// Accept only canonical ArabSeed work URLs: a root-level movie or episode
/// slug (`/<slug>/`), or `/selary/<slug>/` for a series or one of its
/// seasons. Listings, taxonomy, watch/download pages, files and queries are
/// navigation, not works.
fn work_url(value: &str) -> Option<reqwest::Url> {
    let mut parsed = site_url(value)?;
    if parsed.query().is_some() {
        return None;
    }
    let trimmed = parsed.path().trim_matches('/').to_owned();
    if trimmed.is_empty() {
        return None;
    }
    let slug = match trimmed.strip_prefix("selary/") {
        Some(slug) => slug,
        None => trimmed.as_str(),
    };
    if slug.is_empty()
        || slug.contains('/')
        || slug.contains('.')
        || (!trimmed.starts_with("selary/") && RESERVED_ROOT_SLUGS.contains(&slug))
    {
        return None;
    }
    parsed.set_path(&format!("/{trimmed}/"));
    Some(parsed)
}

fn is_series_url(url: &reqwest::Url) -> bool {
    url.path().starts_with("/selary/")
}

fn work_id(url: &reqwest::Url) -> String {
    let path = url.path().trim_matches('/');
    match path.strip_prefix("selary/") {
        Some(slug) => format!("{ARABSEED_PROVIDER_ID}:series:{slug}"),
        None => format!("{ARABSEED_PROVIDER_ID}:{path}"),
    }
}

/// `<post>/watch/`, the page that holds the server list.
fn watch_url(post: &reqwest::Url) -> reqwest::Url {
    let mut url = post.clone();
    url.set_path(&format!("{}/watch/", post.path().trim_end_matches('/')));
    url
}

/// A poster on one of the site's image hosts, kept on its own host.
fn image_url(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || value.starts_with("data:") || value.contains("/no-image") {
        return None;
    }
    let url = reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&format!("{BASE}{value}")))
        .ok()?;
    (plain_https(&url) && SITE.owns_image_host(&host_of(&url)) && url.path().starts_with("/wp-content/"))
        .then(|| url.to_string())
}

// --- Requests ---------------------------------------------------------------

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                // Redirects are followed by hand, and only between the
                // site's own hosts.
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(crate::providers::site::UA)
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

async fn read_capped(response: reqwest::Response) -> Result<String, RequestFailure> {
    let max = SITE.max_page_bytes;
    if response.headers().contains_key("cf-mitigated") {
        return Err(RequestFailure::retryable(
            "ArabSeed is behind a Cloudflare browser check right now",
        ));
    }
    let status = response.status();
    if !status.is_success() {
        let message = format!("ArabSeed request failed with HTTP {status}");
        return Err(if status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            RequestFailure::retryable(message)
        } else {
            RequestFailure::permanent(message)
        });
    }
    if response.content_length().is_some_and(|length| length > max as u64) {
        return Err(RequestFailure::permanent("ArabSeed response exceeds the 4 MiB limit"));
    }
    let mut response = response;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        RequestFailure::retryable(format!("ArabSeed response could not be read: {error}"))
    })? {
        body.extend_from_slice(&chunk);
        if body.len() > max {
            return Err(RequestFailure::permanent("ArabSeed response exceeds the 4 MiB limit"));
        }
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

/// GETs a page on one of `hosts`, following at most a few redirects, all of
/// which must stay on `hosts`. Circuit admission and health bookkeeping wrap
/// the whole redirect chain as one provider request.
async fn fetch_page(
    url: &reqwest::Url,
    referer: Option<&str>,
    hosts: &[&str],
) -> Result<(reqwest::Url, String), String> {
    crate::provider_reliability::request_with_retry(ARABSEED_PROVIDER_ID, 1, || async {
        let mut current = url.clone();
        for _ in 0..=MAX_REDIRECTS {
            if !plain_https(&current) || !hosts.contains(&host_of(&current).as_str()) {
                return Err(RequestFailure::permanent("Unsupported ArabSeed request URL"));
            }
            let mut request = client()
                .map_err(RequestFailure::permanent)?
                .get(current.clone())
                .header("accept", "text/html,application/xhtml+xml,*/*;q=0.8");
            if let Some(referer) = referer {
                request = request.header("referer", referer);
            }
            let response = request.send().await.map_err(|error| {
                RequestFailure::retryable(format!("ArabSeed request failed: {error}"))
            })?;
            if response.status().is_redirection() {
                let location = response
                    .headers()
                    .get("location")
                    .and_then(|value| value.to_str().ok())
                    .ok_or_else(|| RequestFailure::permanent("ArabSeed redirect had no location"))?;
                let next = current.join(location).map_err(|_| {
                    RequestFailure::permanent("ArabSeed redirect had an invalid location")
                })?;
                if !plain_https(&next) || !hosts.contains(&host_of(&next).as_str()) {
                    return Err(RequestFailure::permanent(format!(
                        "ArabSeed redirected off the site to {}",
                        next.host_str().unwrap_or_default()
                    )));
                }
                current = next;
                continue;
            }
            let body = read_capped(response).await?;
            return Ok((current, body));
        }
        Err(RequestFailure::permanent("ArabSeed redirected too many times"))
    })
    .await
}

async fn get_page(value: &str) -> Result<(reqwest::Url, String), String> {
    let url = site_page(value).ok_or_else(|| "Unsupported ArabSeed request URL".to_owned())?;
    fetch_page(&url, None, SITE.hosts).await
}

/// Runs `tasks` a few at a time and returns their results in order; a task
/// that panicked yields `None`.
pub(crate) async fn parallel<T, F>(tasks: Vec<F>) -> Vec<Option<T>>
where
    T: Send + 'static,
    F: Future<Output = T> + Send + 'static,
{
    let mut results: Vec<Option<T>> = (0..tasks.len()).map(|_| None).collect();
    let mut pending = tasks.into_iter().enumerate();
    let mut running = tokio::task::JoinSet::new();
    loop {
        while running.len() < PARALLEL_REQUESTS {
            let Some((position, task)) = pending.next() else {
                break;
            };
            running.spawn(async move { (position, task.await) });
        }
        match running.join_next().await {
            Some(Ok((position, value))) => results[position] = Some(value),
            Some(Err(_)) => {}
            None => break,
        }
    }
    results
}

// --- Text helpers -----------------------------------------------------------

fn text_of(node: &Selection<'_>) -> String {
    clean_text(&node.text().to_string())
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

fn ascii_digit(character: char) -> Option<char> {
    match character {
        '0'..='9' => Some(character),
        '٠'..='٩' => char::from_u32(character as u32 - 0x0660 + 0x30),
        '۰'..='۹' => char::from_u32(character as u32 - 0x06f0 + 0x30),
        _ => None,
    }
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

/// The number written right after a marker word ("الحلقة 12").
fn leading_number(value: &str) -> Option<u32> {
    let rest = value.trim_start_matches(|character: char| {
        character.is_whitespace() || matches!(character, '-' | '_' | ':' | '.')
    });
    let number: String = rest.chars().map_while(ascii_digit).collect();
    number.parse::<u32>().ok().filter(|number| *number > 0)
}

/// Reads "الحلقة 10" from a label, else the slug's "الحلقة-10" or "-eps10".
fn episode_number(label: &str, url: &str) -> Option<u32> {
    let decoded = decode(url);
    label
        .rsplit_once("الحلقة")
        .and_then(|(_, rest)| leading_number(rest))
        .or_else(|| {
            decoded
                .split_once("الحلقة")
                .and_then(|(_, rest)| leading_number(rest))
        })
        .or_else(|| {
            decoded
                .to_ascii_lowercase()
                .rsplit_once("-eps")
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

/// Reads "الموسم 2", "الموسم الثاني", "الموسم-الثاني-عشر" (12) and so on
/// from a label or a decoded slug; `None` when there is no season marker.
fn season_number(text: &str) -> Option<u32> {
    let decoded = decode(text);
    let (_, rest) = decoded.split_once("الموسم")?;
    let mut words = rest
        .split(|character: char| character.is_whitespace() || matches!(character, '-' | '_' | '/'))
        .filter(|word| !word.is_empty());
    let first = words.next()?;
    if let Some(number) = leading_number(first) {
        return Some(number);
    }
    let normalized = first.replace(['أ', 'إ', 'آ'], "ا");
    match normalized.as_str() {
        "العاشر" => return Some(10),
        "العشرون" | "العشرين" => return Some(20),
        _ => {}
    }
    match (ordinal_unit(first), words.next()) {
        (Some(unit), Some("عشر")) => Some(10 + unit),
        (Some(unit), _) if normalized != "الحادي" => Some(unit),
        _ => None,
    }
}

// --- Listings ---------------------------------------------------------------

/// Card anchors across the theme's listings: movie and episode blocks, the
/// search page's series boxes and the series rails' cards.
const CARD_ANCHORS: &str = "a.movie__block, .series__box > a, .innov-series-card > a";

fn card_image(anchor: &Selection<'_>) -> String {
    anchor
        .select("img")
        .iter()
        .find_map(|img| {
            img.attr("data-src")
                .and_then(|value| image_url(&value))
                .or_else(|| img.attr("src").and_then(|value| image_url(&value)))
        })
        .unwrap_or_default()
}

/// Song pages ("اغنية … mp3", quality badge `Mp3`, category أغاني): the site
/// lists them in searches next to films, but they have no video to play.
fn is_audio_only(anchor: &Selection<'_>) -> bool {
    anchor
        .select(".__quality")
        .iter()
        .any(|node| node.text().trim().eq_ignore_ascii_case("mp3"))
}

fn parse_card(anchor: &Selection<'_>) -> Option<Card> {
    if is_audio_only(anchor) {
        return None;
    }
    let url = work_url(&anchor.attr("href")?)?;
    let name = anchor
        .select("h3")
        .iter()
        .map(|node| text_of(&node))
        .find(|value| !value.is_empty())
        .or_else(|| anchor.attr("title").map(|value| clean_text(&value)))
        .filter(|value| !value.is_empty())
        .or_else(|| {
            anchor
                .select("img[alt]")
                .iter()
                .find_map(|img| img.attr("alt").map(|value| clean_text(&value)))
        })
        .filter(|value| !value.is_empty())?;
    // Episode cards show `<div class="__number">الحلقة<span>10</span></div>`.
    let episode = anchor
        .select(".__number span")
        .iter()
        .find_map(|node| digits(&node.text()))
        .filter(|number| *number > 0);
    Some(Card {
        name,
        url: url.to_string(),
        image: card_image(anchor),
        episode,
    })
}

fn cards_in(node: &Selection<'_>) -> Vec<Card> {
    let mut cards: Vec<Card> = Vec::new();
    for anchor in node.select(CARD_ANCHORS).iter() {
        if let Some(card) = parse_card(&anchor) {
            if !cards.iter().any(|existing| existing.url == card.url) {
                cards.push(card);
            }
        }
    }
    cards
}

/// A paged listing: a category, `/recently/` or a search page.
fn parse_cards(html: &str, flow: &'static str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    let list = document.select("#ajax__area, .movies__list, .series__list").first();
    if !list.exists() {
        return Err(layout_changed(flow, "an #ajax__area or .series__list listing"));
    }
    let cards = cards_in(&list);
    // An empty list, or one whose only entry is the "لا يوجد نتائج" notice,
    // is how the theme renders "no results" (an empty search, a page past
    // the end). Linked entries that yield no card mean the markup changed.
    let only_songs = {
        let anchors = list.select(CARD_ANCHORS);
        anchors.exists() && anchors.iter().all(|anchor| is_audio_only(&anchor))
    };
    if cards.is_empty() && !only_songs && list.select("ul > li a[href]").exists() {
        return Err(layout_changed(flow, "at least one a.movie__block or .series__box card"));
    }
    Ok(cards)
}

/// The rails of `/movies/` (one `.slider__cats` per category) or `/series/`
/// (one `section.blocks__section` per category).
fn parse_rails(html: &str, flow: &'static str) -> Result<Vec<Rail>, String> {
    let document = Document::from(html);
    let mut groups = document.select(".slider__cats");
    if !groups.exists() {
        groups = document.select("section.blocks__section");
    }
    let mut rails: Vec<Rail> = Vec::new();
    for group in groups.iter() {
        let items = cards_in(&group);
        if items.is_empty() {
            continue;
        }
        let title = group
            .select(".__head__text")
            .iter()
            .map(|node| text_of(&node))
            .find(|value| !value.is_empty())
            .unwrap_or_else(|| "ArabSeed".to_owned());
        rails.push(Rail { title, items });
    }
    if rails.is_empty() {
        return Err(layout_changed(flow, "category rails with movie or series cards"));
    }
    Ok(rails)
}

/// English names for [`CATEGORIES`], by position; the app's interface is English.
const CATEGORY_LABELS: [&str; 19] = [
    "Foreign movies", "Arabic movies", "Turkish movies", "Indian movies", "Asian movies",
    "Animated movies", "Dubbed movies", "Netflix movies", "Classic movies",
    "Foreign series", "Arabic series", "Turkish series", "Cartoon series", "Dubbed series",
    "Netflix series", "Korean series", "Egyptian series", "Indian series", "Wrestling",
];

/// Category archives the browse screen offers, as `(slug, label)`.
const CATEGORIES: [(&str, &str); 19] = [
    ("foreign-movies", "أفلام أجنبية"),
    ("arabic-movies", "أفلام عربية"),
    ("turkish-movies", "أفلام تركية"),
    ("indian-movies", "أفلام هندية"),
    ("asian-movies", "أفلام آسيوية"),
    ("animation-movies", "أفلام أنيميشن"),
    ("dubbed-movies", "أفلام مدبلجة"),
    ("netflix/netflix-movies", "أفلام نتفليكس"),
    (
        "%d8%a7%d9%81%d9%84%d8%a7%d9%85-%d9%83%d9%84%d8%a7%d8%b3%d9%8a%d9%83%d9%8a%d9%87",
        "أفلام كلاسيكية",
    ),
    ("foreign-series", "مسلسلات أجنبية"),
    ("arabic-series", "مسلسلات عربية"),
    ("turkish-series", "مسلسلات تركية"),
    ("cartoon-series", "مسلسلات كرتون"),
    ("dubbed-series", "مسلسلات مدبلجة"),
    ("netflix/netflix-series", "مسلسلات نتفليكس"),
    (
        "%d9%85%d8%b3%d9%84%d8%b3%d9%84%d8%a7%d8%aa-%d9%83%d9%88%d8%b1%d9%8a%d9%87",
        "مسلسلات كورية",
    ),
    (
        "%d9%85%d8%b3%d9%84%d8%b3%d9%84%d8%a7%d8%aa-%d9%85%d8%b5%d8%b1%d9%8a%d9%87",
        "مسلسلات مصرية",
    ),
    (
        "%d9%85%d8%b3%d9%84%d8%b3%d9%84%d8%a7%d8%aa-%d9%87%d9%86%d8%af%d9%8a%d8%a9",
        "مسلسلات هندية",
    ),
    ("wwe-shows", "مصارعة"),
];

/// The listing path for a browse request. A category wins over the type;
/// without one, movies and series default to the foreign archives (the
/// largest) and no type at all to `/recently/`.
fn category_path(kind: Option<&str>, page: u32, genre: Option<&str>) -> Result<String, String> {
    let mut path = match genre.map(|value| value.trim().trim_matches('/')).filter(|value| !value.is_empty()) {
        Some(genre) => {
            let valid = genre.chars().all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '%' | '/')
            }) && !genre.contains("//")
                && genre.split('/').count() <= 2;
            if !valid {
                return Err("Unsupported ArabSeed category filter".to_owned());
            }
            format!("/category/{genre}/")
        }
        None => match kind {
            Some("movies") => "/category/foreign-movies/".to_owned(),
            Some("series") => "/category/foreign-series/".to_owned(),
            None => "/recently/".to_owned(),
            Some(_) => return Err("Unsupported ArabSeed catalog type".to_owned()),
        },
    };
    if page > 1 {
        path.push_str(&format!("page/{page}/"));
    }
    Ok(path)
}

// --- Detail -----------------------------------------------------------------

fn poster(document: &Document) -> String {
    document
        .select(".poster__single img")
        .iter()
        .find_map(|img| {
            img.attr("data-src")
                .and_then(|value| image_url(&value))
                .or_else(|| img.attr("src").and_then(|value| image_url(&value)))
        })
        .or_else(|| {
            first_attr(document, "meta[property='og:image']", "content")
                .and_then(|value| image_url(&value))
        })
        .unwrap_or_default()
}

fn genres(document: &Document) -> Vec<String> {
    let mut values = Vec::new();
    for link in document.select(".info__area a[href*='/genre/']").iter() {
        let label = text_of(&link);
        if !label.is_empty() && !values.contains(&label) {
            values.push(label);
        }
    }
    values
}

fn has_episode_list(document: &Document) -> bool {
    document
        .select("ul.episodes__list, #seasons__list, #myseed_seasons_list")
        .exists()
}

/// The parent series linked from an episode's breadcrumb, if the page has one.
fn parent_series_page(document: &Document) -> Option<reqwest::Url> {
    document
        .select(".bread__crumbs a[href*='/selary/']")
        .iter()
        .next()
        .and_then(|link| link.attr("href"))
        .and_then(|href| work_url(&href))
        .filter(is_series_url)
}

/// Episode posts on the root path are valid legacy URLs, but their saved
/// identity must be the series when the site identifies a parent series.
/// Keep the original post if the breadcrumb or parent page is unavailable.
async fn canonical_series_work(
    canonical: reqwest::Url,
    html: String,
    work: MediaWork,
) -> (reqwest::Url, String, MediaWork) {
    if work.kind != MediaKind::Series || is_series_url(&canonical) {
        return (canonical, html, work);
    }
    let parent = {
        let document = Document::from(html.as_str());
        parent_series_page(&document)
    };
    let Some(parent) = parent.filter(|parent| parent != &canonical) else {
        return (canonical, html, work);
    };
    let Ok((_, parent_html)) = get_page(parent.as_str()).await else {
        return (canonical, html, work);
    };
    let Ok(parent_work) = parse_work(parent.as_str(), &parent_html) else {
        return (canonical, html, work);
    };
    if parent_work.kind != MediaKind::Series {
        return (canonical, html, work);
    }
    (parent, parent_html, parent_work)
}

fn parse_work(url: &str, html: &str) -> Result<MediaWork, String> {
    let parsed = work_url(url).ok_or_else(|| "Unsupported ArabSeed work URL".to_owned())?;
    let document = Document::from(html);
    let title = first_text(&document, &["h1.post__name"])
        .ok_or_else(|| layout_changed("detail", "a post title in h1.post__name"))?;
    let description = first_text(&document, &[".post__story"])
        .or_else(|| {
            first_attr(&document, "meta[property='og:description']", "content")
                .map(|value| clean_text(&value))
        })
        .or_else(|| {
            first_attr(&document, "meta[name='description']", "content")
                .map(|value| clean_text(&value))
        })
        .unwrap_or_default();
    let kind = if is_series_url(&parsed) || has_episode_list(&document) || title.contains("الحلقة")
    {
        MediaKind::Series
    } else {
        MediaKind::Movie
    };
    Ok(MediaWork {
        id: work_id(&parsed),
        provider: ARABSEED_PROVIDER_ID.to_owned(),
        kind,
        title,
        url: parsed.to_string(),
        image: poster(&document),
        description,
        genres: genres(&document),
    })
}

/// One season of a series: its number and the page to fetch it from.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SeasonLink {
    number: u32,
    /// Where to fetch the season, on the host the link named.
    fetch: String,
    /// The canonical `myseed.tv` URL, to recognise the current page.
    url: String,
}

fn season_links(document: &Document, page_url: &reqwest::Url) -> Vec<SeasonLink> {
    let mut raw: Vec<(String, String)> = document
        .select("#myseed_seasons_list li[data-url], #seasons__list li[data-url]")
        .iter()
        .filter_map(|item| {
            let href = item.attr("data-url")?.to_string();
            Some((href, text_of(&item)))
        })
        .collect();
    if raw.is_empty() {
        raw = document
            .select("a.season__btn[href]")
            .iter()
            .filter_map(|link| Some((link.attr("href")?.to_string(), text_of(&link))))
            .collect();
    }
    // A single-season show has no season list; an episode page then points
    // at its series through the breadcrumb, whose page lists every episode.
    if raw.is_empty() && !is_series_url(page_url) {
        if let Some(link) = document
            .select(".bread__crumbs a[href*='/selary/']")
            .iter()
            .last()
        {
            if let Some(href) = link.attr("href") {
                raw.push((href.to_string(), text_of(&link)));
            }
        }
    }

    let mut seasons: Vec<SeasonLink> = Vec::new();
    for (position, (href, label)) in raw.into_iter().enumerate() {
        let (Some(fetch), Some(url)) = (site_page(&href), work_url(&href)) else {
            continue;
        };
        if !is_series_url(&url) || seasons.iter().any(|season| season.url == url.as_str()) {
            continue;
        }
        let mut number = season_number(&label)
            .or_else(|| season_number(url.as_str()))
            .unwrap_or(position as u32 + 1);
        if seasons.iter().any(|season| season.number == number) {
            number = position as u32 + 1;
            if seasons.iter().any(|season| season.number == number) {
                continue;
            }
        }
        seasons.push(SeasonLink {
            number,
            fetch: fetch.to_string(),
            url: url.to_string(),
        });
    }
    seasons.sort_by_key(|season| season.number);
    seasons.truncate(MAX_SEASONS);
    seasons
}

/// The episodes in a page's `ul.episodes__list`, all filed under `season`.
fn page_episodes(document: &Document, work_id: &str, season: u32) -> Vec<Episode> {
    let mut episodes: Vec<Episode> = Vec::new();
    for link in document.select("ul.episodes__list li a[href]").iter() {
        let Some(href) = link.attr("href") else {
            continue;
        };
        let Some(url) = work_url(&href).filter(|url| !is_series_url(url)) else {
            continue;
        };
        let label = link
            .select(".epi__num")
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
            name: format!("الحلقة {number}"),
            url: url.to_string(),
            season_id: Some(season_id),
            season_number: Some(season),
            season_title: Some(format!("Season {season}")),
        });
    }
    episodes
}

/// The next page of a long season's episode list.
fn more_episodes_link(document: &Document) -> Option<reqwest::Url> {
    let href = first_attr(document, "a.myseed-more-episodes[href]", "href")?;
    site_page(&href).filter(|url| url.path().starts_with("/selary/") && url.query().is_none())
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
                title: format!("Season {number}"),
                episodes: vec![episode.clone()],
            });
        }
    }
    seasons.sort_by_key(|season| season.number);
    seasons
}

/// Builds the detail for `url` from its page and, for a series, the pages of
/// each season (`(season number, pages)`, a long season spanning several).
/// A lone episode post with no list stands for itself.
fn parse_detail(url: &str, html: &str, seasons: &[(u32, Vec<String>)]) -> Result<Anime, String> {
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
            for (season, pages) in seasons {
                for page in pages {
                    let document = Document::from(page.as_str());
                    for episode in page_episodes(&document, &work.id, *season) {
                        if !episodes.iter().any(|existing| {
                            existing.number == episode.number
                                && existing.season_number == episode.season_number
                        }) {
                            episodes.push(episode);
                        }
                    }
                }
            }
            if episodes.is_empty() {
                if work.url.starts_with(&format!("{BASE}/selary/")) {
                    return Err(layout_changed(
                        "series detail",
                        "season pages with episodes in ul.episodes__list",
                    ));
                }
                let number = episode_number(&work.title, &work.url).unwrap_or(1);
                let season = season_number(&work.title)
                    .or_else(|| season_number(&work.url))
                    .unwrap_or(1);
                let season_id = format!("{}:season:{season}", work.id);
                episodes.push(Episode {
                    id: format!("{season_id}:episode:{number}"),
                    number,
                    name: work.title.clone(),
                    url: work.url.clone(),
                    season_id: Some(season_id),
                    season_number: Some(season),
                    season_title: Some(format!("Season {season}")),
                });
            }
            episodes.sort_by_key(|episode| (episode.season_number, episode.number));
            let seasons = seasons_from_episodes(&work.id, &episodes);
            (episodes, seasons, None)
        }
        MediaKind::Anime => return Err("ArabSeed does not serve an anime catalog".to_owned()),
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

/// A season's first page and every "more episodes" page after it. A missing
/// later page leaves the already loaded episodes available.
async fn fetch_season_pages(first: String) -> Result<Vec<String>, String> {
    let mut pages = vec![first];
    while pages.len() < MAX_EPISODE_PAGES {
        let Some(next) = more_episodes_link(&Document::from(pages[pages.len() - 1].as_str())) else {
            break;
        };
        match fetch_page(&next, None, SITE.hosts).await {
            Ok((_, html)) => pages.push(html),
            Err(_) => break,
        }
    }
    Ok(pages)
}

fn keep_available_seasons<T>(
    results: impl IntoIterator<Item = Result<(u32, T), String>>,
) -> Result<Vec<(u32, T)>, String> {
    let mut seasons = Vec::new();
    let mut first_error = None;
    for result in results {
        match result {
            Ok(season) => seasons.push(season),
            Err(error) => { if first_error.is_none() { first_error = Some(error); } }
        }
    }
    if seasons.is_empty() {
        Err(first_error.unwrap_or_else(|| "ArabSeed season request failed".to_owned()))
    } else {
        Ok(seasons)
    }
}

async fn fetch_detail(url: &str) -> Result<Anime, String> {
    let Some(canonical) = work_url(url) else {
        return Err("Unsupported ArabSeed work URL".to_owned());
    };
    let (_, html) = get_page(canonical.as_str()).await?;
    let work = parse_work(canonical.as_str(), &html)?;
    let (canonical, html, work) = canonical_series_work(canonical, html, work).await;
    if work.kind != MediaKind::Series {
        return parse_detail(canonical.as_str(), &html, &[]);
    }

    // `Document` is not `Send`; read what is needed before any await.
    let (links, has_list) = {
        let document = Document::from(html.as_str());
        (
            season_links(&document, &canonical),
            document.select("ul.episodes__list").exists(),
        )
    };
    let mut seasons: Vec<(u32, Vec<String>)> = Vec::new();
    if links.is_empty() {
        // One season, listed on this page (a series page or an episode page
        // of a show without seasons).
        if has_list {
            let number = season_number(&work.title)
                .or_else(|| season_number(canonical.as_str()))
                .unwrap_or(1);
            seasons.push((number, fetch_season_pages(html.clone()).await?));
        }
    } else {
        let tasks: Vec<_> = links
            .iter()
            .cloned()
            .map(|link| {
                let current = (link.url == canonical.as_str()).then(|| html.clone());
                async move {
                    let first = match current {
                        Some(page) => page,
                        None => get_page(&link.fetch).await?.1,
                    };
                    fetch_season_pages(first).await.map(|pages| (link.number, pages))
                }
            })
            .collect();
        let results = parallel(tasks).await.into_iter().map(|result| {
            result.unwrap_or_else(|| Err("ArabSeed season request task failed".to_owned()))
        });
        seasons = keep_available_seasons(results)?;
    }
    parse_detail(canonical.as_str(), &html, &seasons)
}

// --- Playback ---------------------------------------------------------------

/// One server of one quality on a watch page.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ServerEntry {
    quality: u32,
    index: String,
    active: bool,
    /// The server's link (`/vids.php?t=…`, a wrapper or an embed URL), when
    /// the page or a lookup has provided it.
    link: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WatchPage {
    post_id: String,
    csrf_token: String,
    /// `main__obj.home__url`, the host the theme sends its XHR to.
    home: Option<String>,
    qualities: Vec<u32>,
    servers: Vec<ServerEntry>,
}

fn small_number(value: &str, max_len: usize) -> Option<String> {
    let value = value.trim();
    (!value.is_empty() && value.len() <= max_len && value.chars().all(|c| c.is_ascii_digit()))
        .then(|| value.to_owned())
}

/// A value from the page's inline `main__obj`/`object__info` objects.
fn script_value(html: &str, key: &str) -> Option<String> {
    let pattern = regex::Regex::new(&format!(
        r#"['"]?{}['"]?\s*:\s*['"]([^'"\s]{{1,200}})['"]"#,
        regex::escape(key)
    ))
    .ok()?;
    pattern
        .captures(html)
        .map(|caps| caps[1].to_owned())
}

fn parse_server_items(html: &str, default_quality: Option<u32>) -> Vec<ServerEntry> {
    let document = Document::from(html);
    let mut entries: Vec<ServerEntry> = Vec::new();
    for item in document.select("li[data-server]").iter() {
        let Some(index) = item.attr("data-server").and_then(|value| small_number(&value, 4)) else {
            continue;
        };
        let Some(quality) = item
            .attr("data-qu")
            .and_then(|value| digits(&value))
            .or(default_quality)
        else {
            continue;
        };
        if entries
            .iter()
            .any(|entry| entry.quality == quality && entry.index == index)
        {
            continue;
        }
        let link = item
            .attr("data-link")
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        entries.push(ServerEntry {
            quality,
            index,
            active: item.has_class("active"),
            link,
        });
    }
    entries
}

fn parse_watch_page(html: &str) -> Result<WatchPage, String> {
    let document = Document::from(html);
    if !document.select(".servers__list, .watch__servers__list").exists() {
        return Err(layout_changed("playback", "a .servers__list with li[data-server] servers"));
    }
    let servers = parse_server_items(
        &document.select(".servers__list").html().to_string(),
        None,
    );
    let csrf_token = script_value(html, "csrf__token")
        .filter(|token| token.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or_else(|| layout_changed("playback", "main__obj.csrf__token"))?;
    let post_id = script_value(html, "psot_id")
        .and_then(|value| small_number(&value, 12))
        .or_else(|| {
            first_attr(&document, ".servers__list li[data-post]", "data-post")
                .and_then(|value| small_number(&value, 12))
        })
        .ok_or_else(|| layout_changed("playback", "the post id in object__info"))?;
    let mut qualities: Vec<u32> = document
        .select(".qualities__list li[data-quality]")
        .iter()
        .filter_map(|item| item.attr("data-quality").and_then(|value| digits(&value)))
        .filter(|quality| (144..=4320).contains(quality))
        .collect();
    for server in &servers {
        if !qualities.contains(&server.quality) {
            qualities.push(server.quality);
        }
    }
    qualities.sort_unstable_by(|a, b| b.cmp(a));
    qualities.dedup();
    if qualities.is_empty() {
        return Err(layout_changed("playback", "watch qualities or servers"));
    }
    Ok(WatchPage {
        post_id,
        csrf_token,
        home: script_value(html, "home__url"),
        qualities,
        servers,
    })
}

#[derive(serde::Deserialize)]
struct AjaxResponse {
    #[serde(rename = "type")]
    kind: Option<String>,
    message: Option<String>,
    html: Option<String>,
    server: Option<String>,
}

fn ajax_response(body: &str) -> Result<AjaxResponse, String> {
    let response: AjaxResponse = serde_json::from_str(body.trim())
        .map_err(|_| layout_changed("playback", "a JSON server response"))?;
    if response.kind.as_deref() != Some("success") {
        return Err(format!(
            "ArabSeed refused the server request: {}",
            response.message.as_deref().unwrap_or("unknown error")
        ));
    }
    Ok(response)
}

/// `get__quality__servers` answers with the quality's server list as HTML
/// and the active server's link.
fn parse_quality_response(body: &str, quality: u32) -> Result<Vec<ServerEntry>, String> {
    let response = ajax_response(body)?;
    let mut entries = parse_server_items(response.html.as_deref().unwrap_or_default(), Some(quality));
    if let Some(link) = response.server.filter(|value| !value.trim().is_empty()) {
        if let Some(position) = entries
            .iter()
            .position(|entry| entry.active)
            .or_else(|| (!entries.is_empty()).then_some(0))
        {
            entries[position].link.get_or_insert(link);
        }
    }
    Ok(entries)
}

/// `get__watch__server` answers `{"type":"success","server":"<link>"}`.
fn parse_watch_server_response(body: &str) -> Result<Option<String>, String> {
    Ok(ajax_response(body)?
        .server
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty()))
}

/// A public HTTPS URL on the default port, for third-party hosts.
fn public_https(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value.trim()).ok()?;
    let host = host_of(&url);
    if !plain_https(&url)
        || host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.parse::<std::net::IpAddr>().is_ok()
        || host.starts_with('[')
        || !host.contains('.')
    {
        return None;
    }
    Some(url)
}

/// Unwraps `m.myseed.pics/vid/?id=<base64 URL>`.
fn unwrap_embed(url: &reqwest::Url) -> Option<reqwest::Url> {
    use base64::Engine;
    let encoded = url
        .query_pairs()
        .find(|(key, _)| key == "id" || key == "url")
        .map(|(_, value)| value.into_owned())?;
    let engines = [
        base64::engine::general_purpose::STANDARD,
        base64::engine::general_purpose::STANDARD_NO_PAD,
        base64::engine::general_purpose::URL_SAFE,
        base64::engine::general_purpose::URL_SAFE_NO_PAD,
    ];
    let decoded = engines
        .iter()
        .find_map(|engine| engine.decode(encoded.trim()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())?;
    decoded
        .starts_with("https://")
        .then(|| public_https(&decoded))
        .flatten()
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ServerLink {
    /// `/vids.php?t=…` on the site, which leads to the site's own player.
    Direct(reqwest::Url),
    Embed(reqwest::Url),
}

fn classify_link(raw: &str, base: &reqwest::Url) -> Option<ServerLink> {
    use crate::scrape::parsing::urls::without_www;
    let joined = base.join(raw.trim()).ok()?;
    let host = host_of(&joined);
    if SITE.hosts.contains(&host.as_str()) || ALIAS_HOSTS.contains(&host.as_str()) {
        let page = site_page(joined.as_str())?;
        return (page.path() == "/vids.php" && page.query().is_some())
            .then_some(ServerLink::Direct(page));
    }
    let url = public_https(joined.as_str())?;
    if EMBED_WRAPPERS.contains(&host.as_str()) {
        return unwrap_embed(&url).map(|url| ServerLink::Embed(without_www(url)));
    }
    Some(ServerLink::Embed(without_www(url)))
}

/// `vids.php` answers with one iframe: the player gateway on d.myseed.tv.
fn parse_vids_page(html: &str) -> Option<reqwest::Url> {
    let src = first_attr(&Document::from(html), "iframe[src]", "src")?;
    let url = public_https(&src)?;
    (host_of(&url) == PLAYER_HOST && url.path() == "/player-gateway.php").then_some(url)
}

/// The gateway's `<video><source src>`: an MP4 (or HLS) on a rotating CDN.
fn parse_gateway(html: &str) -> Option<reqwest::Url> {
    let document = Document::from(html);
    document
        .select("video source[src], video[src]")
        .iter()
        .find_map(|node| {
            let url = public_https(&node.attr("src")?)?;
            let path = url.path().to_ascii_lowercase();
            (path.ends_with(".mp4") || path.contains(".m3u8")).then_some(url)
        })
}

fn is_hls(url: &str) -> bool {
    reqwest::Url::parse(url)
        .map(|url| url.path().to_ascii_lowercase().contains(".m3u8"))
        .unwrap_or(false)
}

/// The file only answers with the player's Referer, which the webview cannot
/// send, so the source is `proxied`: Rust adds the Referer (HLS through
/// `stream_media`, files through the `stream` protocol).
fn direct_source(quality: u32, url: &str) -> Source {
    let mime = if is_hls(url) { "application/vnd.apple.mpegurl" } else { "video/mp4" };
    if let Ok(parsed) = reqwest::Url::parse(url) {
        crate::providers::embeds::grant(&parsed, DIRECT_REFERER);
    }
    Source {
        label: format!("MySeed {quality}p"),
        res: Some(quality),
        premium: false,
        src: url.to_owned(),
        provider_id: ARABSEED_PROVIDER_ID.to_owned(),
        server_id: "myseed".to_owned(),
        server_name: "MySeed".to_owned(),
        target: PlaybackTarget::Direct { url: url.to_owned() },
        mime: Some(mime.to_owned()),
        headers: BTreeMap::new(),
        referer: None,
        subtitles: Vec::new(),
        audio_tracks: Vec::new(),
        transcript: None,
        proxied: true,
    }
}

/// "vidara.to" -> "Vidara".
fn host_label(host: &str) -> String {
    let name = host.trim_start_matches("www.").split('.').next().unwrap_or(host);
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => host.to_owned(),
    }
}

fn embed_source(quality: u32, url: &reqwest::Url, group: &str) -> Source {
    let host = host_of(url);
    let label = format!("{} {quality}p", host_label(&host));
    Source {
        label: label.clone(),
        res: Some(quality),
        premium: false,
        src: url.to_string(),
        provider_id: ARABSEED_PROVIDER_ID.to_owned(),
        server_id: host,
        server_name: label,
        target: PlaybackTarget::Embed {
            url: url.to_string(),
            provider: group.to_owned(),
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

/// A server whose link has been classified, and for the direct server, the
/// file its player page names.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Resolved {
    Direct { quality: u32, index: String, file: String },
    Embed { quality: u32, index: String, url: reqwest::Url },
}

/// Turns resolved servers into sources, best quality first and the direct
/// server first within a quality. Embeds whose host is not on the reviewed
/// iframe allowlist are skipped and their hosts returned.
fn sources_from_servers(mut servers: Vec<Resolved>) -> (Vec<Source>, Vec<String>) {
    let key = |server: &Resolved| match server {
        Resolved::Direct { quality, index, .. } => (std::cmp::Reverse(*quality), 0u8, index.parse::<u32>().unwrap_or(0)),
        Resolved::Embed { quality, index, .. } => (std::cmp::Reverse(*quality), 1u8, index.parse::<u32>().unwrap_or(0)),
    };
    servers.sort_by_key(key);
    let mut sources: Vec<Source> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for server in servers {
        match server {
            Resolved::Direct { quality, file, .. } => {
                if !sources.iter().any(|source| source.src == file) {
                    sources.push(direct_source(quality, &file));
                }
            }
            Resolved::Embed { quality, url, .. } => {
                match crate::scrape::parsing::urls::embedded_player_provider(url.as_str()) {
                    Some(group) => {
                        if !sources.iter().any(|source| source.src == url.as_str()) {
                            sources.push(embed_source(quality, &url, group));
                        }
                    }
                    None => {
                        let host = host_of(&url);
                        if !skipped.contains(&host) {
                            skipped.push(host);
                        }
                    }
                }
            }
        }
    }
    (sources, skipped)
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
                resolution: source.res,
                url: source.src,
                mime: source.mime,
                headers: source.headers,
                // Offers carry no proxy flag; name the Referer the file needs.
                referer: source
                    .referer
                    .or_else(|| source.proxied.then(|| DIRECT_REFERER.to_owned())),
                server,
                embed,
                subtitles: source.subtitles,
                audio_tracks: source.audio_tracks,
                transcript: source.transcript,
            }
        })
        .collect()
}

/// The URL of one of the theme's AJAX handlers on the host the page names.
fn ajax_endpoint(page: &WatchPage, landed: &reqwest::Url, name: &str) -> Result<reqwest::Url, String> {
    let host = page
        .home
        .as_deref()
        .and_then(|home| reqwest::Url::parse(home).ok())
        .filter(|home| plain_https(home) && SITE.hosts.contains(&host_of(home).as_str()))
        .map(|home| host_of(&home))
        .unwrap_or_else(|| host_of(landed));
    reqwest::Url::parse(&format!("https://{host}/{name}/")).map_err(|error| error.to_string())
}

/// The site drops some requests at random (one live run lost the 480p direct
/// server this way), so each server lookup gets a few attempts.
async fn with_retries<T, F, Fut>(mut attempt: F) -> Result<T, String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    let mut last_error = String::new();
    for round in 0..LOOKUP_ATTEMPTS {
        match attempt().await {
            Ok(value) => return Ok(value),
            Err(error) => last_error = error,
        }
        if round + 1 < LOOKUP_ATTEMPTS {
            tokio::time::sleep(std::time::Duration::from_millis(350 * (round as u64 + 1))).await;
        }
    }
    Err(last_error)
}

const LOOKUP_ATTEMPTS: usize = 3;

/// Follows the direct server: `vids.php` (with the watch page as Referer),
/// then the player gateway (with the site's origin as Referer, as the
/// iframe's `referrerpolicy="origin"` sends it).
async fn resolve_direct(vids: reqwest::Url, referer: reqwest::Url) -> Result<String, String> {
    let (landed, html) = fetch_page(&vids, Some(referer.as_str()), SITE.hosts).await?;
    let gateway = parse_vids_page(&html)
        .ok_or_else(|| layout_changed("playback", "the player gateway iframe in vids.php"))?;
    let origin = format!("https://{}/", host_of(&landed));
    let (_, player) = fetch_page(&gateway, Some(&origin), &[PLAYER_HOST]).await?;
    parse_gateway(&player)
        .map(|url| url.to_string())
        .ok_or_else(|| layout_changed("playback", "a <video><source> in the player gateway"))
}

/// Every server the site lists for the episode is closed or lost the video.
const GONE: &str = "ArabSeed no longer has a working video for this episode. Try another provider.";

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    let Some(post) = work_url(url).filter(|url| !is_series_url(url)) else {
        return Err("Unsupported ArabSeed playback URL".to_owned());
    };
    let (landed, html) = get_page(watch_url(&post).as_str()).await?;
    let page = parse_watch_page(&html)?;
    let poster = first_attr(&Document::from(html.as_str()), "meta[property='og:image']", "content")
        .and_then(|value| image_url(&value))
        .unwrap_or_default();

    // The page carries one quality's servers; the theme loads the others on
    // demand.
    let mut servers = page.servers.clone();
    let missing: Vec<u32> = page
        .qualities
        .iter()
        .copied()
        .filter(|quality| !servers.iter().any(|server| server.quality == *quality))
        .collect();
    let endpoint = ajax_endpoint(&page, &landed, "get__quality__servers")?;
    let tasks: Vec<_> = missing
        .iter()
        .map(|quality| {
            let (endpoint, referer) = (endpoint.clone(), landed.clone());
            let (post_id, token, quality) = (page.post_id.clone(), page.csrf_token.clone(), *quality);
            async move {
                let quality_text = quality.to_string();
                with_retries(|| async {
                    let body = SITE
                        .post_form(
                            &endpoint,
                            &referer,
                            &[("post_id", &post_id), ("quality", &quality_text), ("csrf_token", &token)],
                        )
                        .await?;
                    parse_quality_response(&body, quality)
                })
                .await
            }
        })
        .collect();
    for entries in parallel(tasks).await.into_iter().flatten().flatten() {
        servers.extend(entries);
    }

    let endpoint = ajax_endpoint(&page, &landed, "get__watch__server")?;
    let pending: Vec<usize> = servers
        .iter()
        .enumerate()
        .filter(|(_, server)| server.link.is_none())
        .map(|(position, _)| position)
        .collect();
    let tasks: Vec<_> = pending
        .iter()
        .map(|&position| {
            let server = &servers[position];
            let (endpoint, referer) = (endpoint.clone(), landed.clone());
            let (post_id, token) = (page.post_id.clone(), page.csrf_token.clone());
            let (quality, index) = (server.quality.to_string(), server.index.clone());
            async move {
                with_retries(|| async {
                    let body = SITE
                        .post_form(
                            &endpoint,
                            &referer,
                            &[
                                ("post_id", &post_id),
                                ("quality", &quality),
                                ("server", &index),
                                ("csrf_token", &token),
                            ],
                        )
                        .await?;
                    parse_watch_server_response(&body)
                })
                .await
            }
        })
        .collect();
    for (position, link) in pending.into_iter().zip(parallel(tasks).await) {
        // A failed lookup leaves the server without a link; it is dropped
        // instead of failing the whole list.
        if let Some(Ok(link)) = link {
            servers[position].link = link;
        }
    }

    let mut resolved: Vec<Resolved> = Vec::new();
    let mut direct: Vec<(u32, String, reqwest::Url)> = Vec::new();
    for server in &servers {
        match server.link.as_deref().and_then(|link| classify_link(link, &landed)) {
            Some(ServerLink::Direct(vids)) => {
                direct.push((server.quality, server.index.clone(), vids));
            }
            Some(ServerLink::Embed(url)) => resolved.push(Resolved::Embed {
                quality: server.quality,
                index: server.index.clone(),
                url,
            }),
            None => {}
        }
    }
    let tasks: Vec<_> = direct
        .iter()
        .map(|(_, _, vids)| {
            let (vids, landed) = (vids.clone(), landed.clone());
            async move { with_retries(|| resolve_direct(vids.clone(), landed.clone())).await }
        })
        .collect();
    let mut direct_errors: Vec<String> = Vec::new();
    for ((quality, index, _), file) in direct.into_iter().zip(parallel(tasks).await) {
        match file {
            Some(Ok(file)) => resolved.push(Resolved::Direct { quality, index, file }),
            Some(Err(error)) => direct_errors.push(error),
            None => {}
        }
    }

    let (sources, skipped) = sources_from_servers(resolved);
    if sources.is_empty() {
        if direct_errors.is_empty()
            && !skipped.is_empty()
            && skipped.iter().all(|host| crate::providers::embeds::closed_host(host))
        {
            return Err(GONE.to_owned());
        }
        let mut reasons = direct_errors;
        if !skipped.is_empty() {
            reasons.push(format!("unreviewed embed hosts: {}", skipped.join(", ")));
        }
        return Err(if reasons.is_empty() {
            layout_changed("playback", "at least one playable server")
        } else {
            format!("ArabSeed playback exposed no playable servers; {}.", reasons.join("; "))
        });
    }
    let sources = crate::providers::embeds::prefer_own_player(sources, EMBED_REFERER).await;
    if sources.is_empty() {
        return Err(GONE.to_owned());
    }
    Ok(EpisodeData {
        sources,
        poster,
        thumbs: String::new(),
        thumbnail_page: String::new(),
        transcript: None,
    })
}

// --- Catalog flows ----------------------------------------------------------

async fn fetch_search(query: &str) -> Result<Vec<Card>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("ArabSeed search query is too long".to_owned());
    }
    let encoded = urlencoding::encode(query);
    let mut cards: Vec<Card> = Vec::new();
    // The "all" tab lists episodes too; movies and series are what a search
    // should open.
    for kind in ["series", "movies"] {
        let (_, html) = get_page(&format!("/find/?word={encoded}&type={kind}")).await?;
        for card in parse_cards(&html, "search")? {
            if !cards.iter().any(|existing| existing.url == card.url) {
                cards.push(card);
            }
        }
    }
    Ok(cards)
}

async fn fetch_home() -> Result<Home, String> {
    let mut rails: Vec<Rail> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    for (path, flow) in [("/movies/", "home movies"), ("/series/", "home series")] {
        match get_page(path).await.and_then(|(_, html)| parse_rails(&html, flow)) {
            Ok(found) => rails.extend(found),
            Err(error) => warnings.push(error),
        }
    }
    if rails.is_empty() {
        return Err(warnings
            .into_iter()
            .next()
            .unwrap_or_else(|| "ArabSeed home returned no titles".to_owned()));
    }
    Ok(Home { rails, warnings })
}

async fn fetch_browse(
    page: u32,
    genre: Option<String>,
    catalog_type: Option<String>,
) -> Result<crate::scrape::BrowseResult, String> {
    let path = category_path(catalog_type.as_deref(), page, genre.as_deref())?;
    let (_, html) = get_page(&path).await?;
    Ok(crate::scrape::BrowseResult {
        items: parse_cards(&html, "category")?,
        sort_options: Vec::new(),
        selected_sort: None,
        ascending: None,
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
        return Err("ArabSeed series returned no episodes".to_owned());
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

pub struct ArabSeedAdapter;

impl ProviderAdapter for ArabSeedAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: ARABSEED_PROVIDER_ID.to_owned(),
            name: "ArabSeed".to_owned(),
            capabilities: Capabilities {
                movies: true,
                series: true,
                anime: false,
                subtitles: false,
                servers: true,
                embeds: true,
            },
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { get_page("/recently/").await.map(|_| ()) })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(fetch_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, crate::scrape::BrowseFilterOptions> {
        Box::pin(async {
            Ok(crate::scrape::BrowseFilterOptions {
                genres: CATEGORIES
                    .iter()
                    .zip(CATEGORY_LABELS)
                    .map(|((value, _), label)| crate::scrape::BrowseFilterOption {
                        value: (*value).to_owned(),
                        label: label.to_owned(),
                    })
                    .collect(),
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
            let Some(canonical) = work_url(&url) else {
                return Err("Unsupported ArabSeed work URL".to_owned());
            };
            let (_, html) = get_page(canonical.as_str()).await?;
            let work = parse_work(canonical.as_str(), &html)?;
            let (_, _, work) = canonical_series_work(canonical, html, work).await;
            Ok(Some(work))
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

    const CATEGORY: &str = include_str!("../../tests/fixtures/arabseed/category.html");
    const CATEGORY_SERIES: &str =
        include_str!("../../tests/fixtures/arabseed/category-series.html");
    const MOVIES_RAILS: &str = include_str!("../../tests/fixtures/arabseed/movies.html");
    const SERIES_RAILS: &str = include_str!("../../tests/fixtures/arabseed/series.html");
    const SEARCH_MOVIES: &str = include_str!("../../tests/fixtures/arabseed/search-movies.html");
    const SEARCH_SERIES: &str = include_str!("../../tests/fixtures/arabseed/search-series.html");
    const SEARCH_EMPTY: &str = include_str!("../../tests/fixtures/arabseed/search-empty.html");
    const MOVIE: &str = include_str!("../../tests/fixtures/arabseed/movie.html");
    const SERIES_PAGE: &str = include_str!("../../tests/fixtures/arabseed/series-page.html");
    const SEASON_PAGED: &str = include_str!("../../tests/fixtures/arabseed/season-paged.html");
    const SEASON_PAGED_2: &str =
        include_str!("../../tests/fixtures/arabseed/season-paged-2.html");
    const EPISODE: &str = include_str!("../../tests/fixtures/arabseed/episode.html");
    const WATCH: &str = include_str!("../../tests/fixtures/arabseed/watch.html");
    const QUALITY_SERVERS: &str =
        include_str!("../../tests/fixtures/arabseed/quality-servers.json");
    const WATCH_SERVER: &str = include_str!("../../tests/fixtures/arabseed/watch-server.json");
    const VIDS: &str = include_str!("../../tests/fixtures/arabseed/vids.html");
    const GATEWAY: &str = include_str!("../../tests/fixtures/arabseed/gateway.html");

    fn movie_url() -> &'static str {
        "https://myseed.tv/%d9%81%d9%8a%d9%84%d9%85-red-snow-2026-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/"
    }

    fn series_url() -> &'static str {
        "https://myseed.tv/selary/%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/"
    }

    fn single_season_url() -> &'static str {
        "https://myseed.tv/selary/%d9%85%d8%b3%d9%84%d8%b3%d9%84-%d8%ad%d8%a8-%d8%a3%d8%b3%d9%88%d8%af/"
    }

    fn episode_url() -> &'static str {
        "https://myseed.tv/%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-s5-eps10/"
    }

    fn base() -> reqwest::Url {
        reqwest::Url::parse("https://myseed.sbs/x/watch/").unwrap()
    }

    /// `Anime` has no `Debug`, so `expect_err` is not available.
    fn detail_error(result: Result<Anime, String>) -> String {
        match result {
            Ok(detail) => panic!("unexpectedly parsed {}", detail.work.url),
            Err(error) => error,
        }
    }

    #[test]
    fn category_cards_keep_canonical_urls_and_lazy_posters() {
        let cards = parse_cards(CATEGORY, "category").expect("category parses");
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].name, "فيلم Red Snow 2026 مترجم");
        assert_eq!(cards[0].url, movie_url());
        assert_eq!(
            cards[0].image,
            "https://myseed.tv/wp-content/uploads/2026/12/xe43Kvbi10VSMeOgqblZfldTqA7-300x450.webp"
        );
        assert_eq!(cards[0].episode, None);
        // The second card only has its poster in `data-src`.
        assert_eq!(
            cards[1].image,
            "https://myseed.tv/wp-content/uploads/2026/12/November-1963-2026-300x450.webp"
        );
        assert!(cards.iter().all(|card| card.url.starts_with("https://myseed.tv/")));
    }

    #[test]
    fn series_categories_list_episode_cards() {
        let cards = parse_cards(CATEGORY_SERIES, "category").expect("series category parses");
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].url, episode_url());
        assert_eq!(cards[0].episode, Some(10));
        assert!(cards.iter().all(|card| card.episode.is_some()));
    }

    #[test]
    fn rails_pages_group_cards_by_category() {
        let movies = parse_rails(MOVIES_RAILS, "home movies").expect("movie rails parse");
        assert_eq!(movies.len(), 2);
        assert_eq!(movies[0].title, "أفلام عربية");
        assert_eq!(movies[0].items.len(), 3);
        assert_eq!(movies[0].items[0].name, "فيلم 7 دوجز 2026");
        assert!(!movies[0].items[0].image.is_empty());

        let series = parse_rails(SERIES_RAILS, "home series").expect("series rails parse");
        assert_eq!(series.len(), 1);
        assert_eq!(series[0].title, "مسلسلات عربية");
        assert_eq!(series[0].items.len(), 3);
        assert!(series[0].items.iter().all(|card| card.url.contains("/selary/")));
        assert_eq!(series[0].items[0].name, "مسلسل بيت بابا الموسم الثاني");

        let error = match parse_rails("<p>new layout</p>", "home movies") {
            Ok(rails) => panic!("unexpectedly parsed {} rails", rails.len()),
            Err(error) => error,
        };
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn search_pages_list_movies_and_series_and_render_no_results_empty() {
        let movies = parse_cards(SEARCH_MOVIES, "search").expect("movie search parses");
        assert_eq!(movies.len(), 3);
        assert!(movies.iter().all(|card| card.name.contains("Batman")));
        // Search results come from myseed.sbs and are moved to myseed.tv.
        assert!(movies.iter().all(|card| card.url.starts_with("https://myseed.tv/")));

        let series = parse_cards(SEARCH_SERIES, "search").expect("series search parses");
        assert_eq!(series.len(), 1);
        assert_eq!(series[0].name, "مسلسل Batman Caped Crusader مترجم");
        assert_eq!(
            series[0].url,
            "https://myseed.tv/selary/%d9%85%d8%b3%d9%84%d8%b3%d9%84-batman-caped-crusader-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/"
        );
        assert!(series[0].image.starts_with("https://myseed.sbs/wp-content/uploads/"));

        assert!(parse_cards(SEARCH_EMPTY, "search").expect("empty search parses").is_empty());
    }

    #[test]
    fn search_skips_song_pages_that_have_no_video() {
        let song = |slug: &str, title: &str| format!(
            r#"<li><a href="https://myseed.sbs/{slug}/" title="{title}" class="movie__block"><div class="post__category hide__md">أغاني عربية</div><div class="__quality hide__md">Mp3</div><div class="post__info"><h3>{title}</h3></div></a></li>"#
        );
        let film = r#"<li><a href="https://myseed.sbs/%d9%81%d9%8a%d9%84%d9%85-x/" title="فيلم الهيبة" class="movie__block"><div class="__quality hide__md">WEB-DL</div><div class="post__info"><h3>فيلم الهيبة</h3></div></a></li>"#;
        let page = format!(
            r#"<div id="ajax__area"><ul>{}{film}</ul></div>"#,
            song("song-1", "اغنية الهيبة mp3")
        );
        let cards = parse_cards(&page, "search").expect("search parses");
        assert_eq!(cards.iter().map(|card| card.name.as_str()).collect::<Vec<_>>(), ["فيلم الهيبة"]);

        // A page of songs only is an empty search, not a changed layout.
        let songs = format!(r#"<div id="ajax__area"><ul>{}{}</ul></div>"#, song("a", "اغنية 1 mp3"), song("b", "اغنية 2 mp3"));
        assert!(parse_cards(&songs, "search").expect("songs-only search parses").is_empty());
    }

    #[test]
    fn missing_or_changed_listing_containers_are_reported() {
        let error = parse_cards("<html><body><p>new layout</p></body></html>", "search")
            .expect_err("missing list must fail");
        assert!(error.contains("layout changed"), "{error}");
        let error = parse_cards(
            r#"<div id="ajax__area"><ul><li><div class="NewCard"><a href="https://myseed.tv/x/">x</a></div></li></ul></div>"#,
            "category",
        )
        .expect_err("entries without cards must fail");
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn movie_detail_maps_metadata_and_one_playback_item() {
        let detail = parse_detail(movie_url(), MOVIE, &[]).expect("movie parses");
        assert_eq!(detail.work.provider, ARABSEED_PROVIDER_ID);
        assert_eq!(detail.work.kind, MediaKind::Movie);
        assert_eq!(detail.work.title, "فيلم Red Snow 2026 مترجم");
        assert_eq!(detail.work.id, format!("arabseed:{}", movie_url().trim_start_matches("https://myseed.tv/").trim_end_matches('/')));
        assert_eq!(detail.work.genres, vec!["Comedy", "Horror"]);
        assert!(detail.work.image.starts_with("https://myseed.sbs/wp-content/uploads/"));
        assert!(detail.work.description.starts_with("في فنلندا"));
        let item = detail.playback_item.expect("movie has an item");
        assert_eq!(item.url, movie_url());
        assert!(detail.episodes.is_empty());
    }

    #[test]
    fn series_pages_list_their_seasons() {
        let document = Document::from(SERIES_PAGE);
        let links = season_links(&document, &work_url(series_url()).unwrap());
        assert_eq!(links.iter().map(|link| link.number).collect::<Vec<_>>(), vec![1, 2, 3, 4, 5]);
        assert!(links.iter().all(|link| link.fetch.starts_with("https://myseed.sbs/selary/")));
        assert!(links.iter().all(|link| link.url.starts_with("https://myseed.tv/selary/")));
        assert!(decode(&links[4].url).contains("الموسم-الخامس"));
    }

    #[test]
    fn one_failed_season_keeps_the_episodes_from_other_seasons() {
        let seasons = keep_available_seasons(vec![
            Ok((1, vec![SERIES_PAGE.to_owned()])),
            Err("ArabSeed request failed with HTTP 404 Not Found".to_owned()),
        ])
        .expect("one loaded season is enough");
        let detail = parse_detail(series_url(), SERIES_PAGE, &seasons).expect("series parses");
        assert_eq!(detail.seasons.len(), 1);
        assert_eq!(detail.seasons[0].number, 1);
        assert!(!detail.episodes.is_empty());

        let error = keep_available_seasons::<Vec<String>>(vec![
            Err("season 1 failed".to_owned()),
            Err("season 2 failed".to_owned()),
        ])
        .expect_err("all failed seasons fail the series");
        assert_eq!(error, "season 1 failed");
    }

    #[test]
    fn series_detail_builds_seasons_from_season_pages() {
        let seasons = vec![
            (1, vec![SERIES_PAGE.to_owned()]),
            (5, vec![EPISODE.to_owned()]),
        ];
        let detail = parse_detail(series_url(), SERIES_PAGE, &seasons).expect("series parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert_eq!(detail.work.title, "مسلسل Animal Control مترجم");
        assert_eq!(
            detail.work.id,
            "arabseed:series:%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-%d9%85%d8%aa%d8%b1%d8%ac%d9%85"
        );
        assert!(detail.playback_item.is_none());
        let order: Vec<(Option<u32>, u32)> = detail
            .episodes
            .iter()
            .map(|episode| (episode.season_number, episode.number))
            .collect();
        assert_eq!(
            order,
            vec![(Some(1), 1), (Some(1), 2), (Some(1), 3), (Some(5), 1), (Some(5), 2), (Some(5), 3)]
        );
        assert_eq!(detail.episodes[0].name, "الحلقة 1");
        assert_eq!(
            detail.episodes[3].id,
            "arabseed:series:%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-%d9%85%d8%aa%d8%b1%d8%ac%d9%85:season:5:episode:1"
        );
        assert_eq!(
            detail.episodes[3].url,
            "https://myseed.tv/%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-s5-eps1/"
        );
        assert!(detail
            .episodes
            .iter()
            .all(|episode| episode.url.starts_with("https://myseed.tv/") && !episode.url.contains("/selary/")));
        assert_eq!(detail.seasons.len(), 2);
        assert_eq!(detail.seasons[1].number, 5);
    }

    #[test]
    fn long_seasons_continue_on_more_episode_pages() {
        let document = Document::from(SEASON_PAGED);
        let more = more_episodes_link(&document).expect("first page links to page 2");
        assert_eq!(
            more.as_str(),
            "https://myseed.sbs/selary/%d9%85%d8%b3%d9%84%d8%b3%d9%84-%d8%ad%d8%a8-%d8%a3%d8%b3%d9%88%d8%af/page/2/"
        );
        assert!(more_episodes_link(&Document::from(SEASON_PAGED_2)).is_none());
        assert!(season_links(&document, &work_url(single_season_url()).unwrap()).is_empty());
        let detail = parse_detail(
            single_season_url(),
            SEASON_PAGED,
            &[(1, vec![SEASON_PAGED.to_owned(), SEASON_PAGED_2.to_owned()])],
        )
        .expect("paged season parses");
        let numbers: Vec<u32> = detail.episodes.iter().map(|episode| episode.number).collect();
        assert_eq!(numbers, vec![1, 2, 41, 42]);
    }

    #[test]
    fn episode_pages_are_series_and_list_every_season() {
        let work = parse_work(episode_url(), EPISODE).expect("episode parses");
        assert_eq!(work.kind, MediaKind::Series);
        assert_eq!(work.id, "arabseed:%d9%85%d8%b3%d9%84%d8%b3%d9%84-animal-control-s5-eps10");
        assert_eq!(work.genres, vec!["كوميديا"]);
        let links = season_links(&Document::from(EPISODE), &work_url(episode_url()).unwrap());
        assert_eq!(links.len(), 5);
        assert!(links.iter().all(|link| link.url.starts_with("https://myseed.tv/selary/")));
    }

    #[test]
    fn single_season_episode_pages_point_at_their_series() {
        let html = r#"<h1 class="post__name">مسلسل حب أسود الحلقة 52</h1>
            <div class="bread__crumbs"><ol><li><a href="https://myseed.tv/series/">x</a></li>
            <li><a href="https://myseed.sbs/selary/%d9%85%d8%b3%d9%84%d8%b3%d9%84-%d8%ad%d8%a8-%d8%a3%d8%b3%d9%88%d8%af/"><span>مسلسل حب أسود</span></a></li></ol></div>"#;
        let links = season_links(&Document::from(html), &work_url("https://myseed.tv/x-52/").unwrap());
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].number, 1);
        assert_eq!(links[0].url, single_season_url());
    }

    #[test]
    fn a_lone_episode_post_stands_for_itself_and_series_need_episodes() {
        let html = r#"<h1 class="post__name">مسلسل X الموسم الثاني الحلقة 7</h1>"#;
        let detail = parse_detail("https://myseed.tv/x-s2-eps7/", html, &[]).expect("lone episode");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert_eq!(detail.episodes.len(), 1);
        assert_eq!(detail.episodes[0].number, 7);
        assert_eq!(detail.episodes[0].season_number, Some(2));

        let error = detail_error(parse_detail(series_url(), SERIES_PAGE, &[(1, vec!["<p>x</p>".to_owned()])]));
        assert!(error.contains("layout changed"), "{error}");
        let error = detail_error(parse_detail(movie_url(), "<h1 class='post__name'> </h1>", &[]));
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn watch_pages_list_480p_servers_qualities_and_the_token() {
        let page = parse_watch_page(WATCH).expect("watch page parses");
        assert_eq!(page.post_id, "200000574");
        assert_eq!(page.csrf_token, "574716f9a1");
        assert_eq!(page.home.as_deref(), Some("https://myseed.sbs/"));
        assert_eq!(page.qualities, vec![1080, 720, 480]);
        assert_eq!(page.servers.len(), 6);
        assert!(page.servers.iter().all(|server| server.quality == 480 && server.link.is_some()));
        assert!(page.servers[0].active);
        assert_eq!(
            ajax_endpoint(&page, &base(), "get__watch__server").unwrap().as_str(),
            "https://myseed.sbs/get__watch__server/"
        );

        let error = parse_watch_page("<p>no players</p>").expect_err("missing servers");
        assert!(error.contains("layout changed"), "{error}");
        let error = parse_watch_page(r#"<div class="servers__list"><ul></ul></div>"#)
            .expect_err("missing token");
        assert!(error.contains("csrf__token"), "{error}");
    }

    #[test]
    fn server_lookups_parse_their_json() {
        let entries = parse_quality_response(QUALITY_SERVERS, 1080).expect("quality servers");
        assert_eq!(entries.len(), 6);
        assert!(entries.iter().all(|entry| entry.quality == 1080));
        assert!(entries[0].link.as_deref().unwrap().starts_with("/vids.php?t="));
        assert!(entries[1..].iter().all(|entry| entry.link.is_none()));

        assert_eq!(
            parse_watch_server_response(WATCH_SERVER).unwrap().as_deref(),
            Some("https://vidara.to/e/PCFWHOMRkqorF")
        );
        let error = parse_watch_server_response(r#"{"type":"error","message":"unauthorized request"}"#)
            .expect_err("refused");
        assert!(error.contains("unauthorized request"), "{error}");
        assert!(parse_watch_server_response("<html>").is_err());
    }

    #[test]
    fn server_links_are_classified_and_wrappers_decoded() {
        assert_eq!(
            classify_link("/vids.php?t=abc", &base()),
            Some(ServerLink::Direct(reqwest::Url::parse("https://myseed.sbs/vids.php?t=abc").unwrap()))
        );
        assert_eq!(
            classify_link("https://m.myseed.pics/vid/?id=aHR0cHM6Ly92aWRhcmEudG8vZS9IWWJCZFNKejNLdVJq", &base()),
            Some(ServerLink::Embed(reqwest::Url::parse("https://vidara.to/e/HYbBdSJz3KuRj").unwrap()))
        );
        assert_eq!(
            classify_link("//www.ok.ru/videoembed/1189887740581", &base()),
            Some(ServerLink::Embed(reqwest::Url::parse("https://ok.ru/videoembed/1189887740581").unwrap()))
        );
        assert_eq!(
            classify_link("https://vidmoly.org/embed-rxa2d4tj740d.html", &base()),
            Some(ServerLink::Embed(reqwest::Url::parse("https://vidmoly.org/embed-rxa2d4tj740d.html").unwrap()))
        );
        use base64::Engine;
        let local = base64::engine::general_purpose::STANDARD.encode("https://127.0.0.1/e/1");
        let plain = base64::engine::general_purpose::STANDARD.encode("http://vidara.to/e/1");
        for bad in [
            format!("https://m.myseed.pics/vid/?id={local}"),
            format!("https://m.myseed.pics/vid/?id={plain}"),
            "https://m.myseed.pics/vid/?id=!!!".to_owned(),
            "http://vidara.to/e/1".to_owned(),
            "https://myseed.tv/other.php?t=1".to_owned(),
            "javascript:alert(1)".to_owned(),
        ] {
            assert_eq!(classify_link(&bad, &base()), None, "{bad}");
        }
    }

    #[test]
    fn the_direct_server_leads_to_an_mp4_on_the_player_gateway() {
        let gateway = parse_vids_page(VIDS).expect("vids page has the gateway");
        assert_eq!(gateway.host_str(), Some("d.myseed.tv"));
        assert_eq!(gateway.path(), "/player-gateway.php");
        assert!(parse_vids_page(r#"<iframe src="https://evil.example/player-gateway.php"></iframe>"#).is_none());
        let file = parse_gateway(GATEWAY).expect("gateway has a source");
        assert_eq!(file.host_str(), Some("cdnfdcp2505.cdn.makeup"));
        assert!(file.path().ends_with("/video.mp4"));
        assert!(parse_gateway(r#"<video><source src="http://cdn.example/a.mp4"></video>"#).is_none());
    }

    #[test]
    fn sources_put_the_best_quality_and_the_direct_server_first() {
        let embed = |quality, index: &str, url: &str| Resolved::Embed {
            quality,
            index: index.to_owned(),
            url: reqwest::Url::parse(url).unwrap(),
        };
        let (sources, skipped) = sources_from_servers(vec![
            embed(480, "1", "https://vidara.to/e/a"),
            Resolved::Direct { quality: 480, index: "0".to_owned(), file: "https://cdn.example/480/video.mp4".to_owned() },
            embed(1080, "3", "https://voe.sx/e/b"),
            embed(1080, "2", "https://unknown-host.example/e/c"),
            Resolved::Direct { quality: 1080, index: "0".to_owned(), file: "https://cdn.example/1080/video.mp4".to_owned() },
        ]);
        let labels: Vec<&str> = sources.iter().map(|source| source.label.as_str()).collect();
        assert_eq!(labels, vec!["MySeed 1080p", "Voe 1080p", "MySeed 480p", "Vidara 480p"]);
        assert_eq!(skipped, vec!["unknown-host.example"]);
        let direct = &sources[0];
        assert!(matches!(&direct.target, PlaybackTarget::Direct { url } if url == "https://cdn.example/1080/video.mp4"));
        assert_eq!(direct.mime.as_deref(), Some("video/mp4"));
        assert_eq!(direct.referer, None);
        assert!(direct.proxied, "the file needs a Referer the webview cannot send");
        assert_eq!(direct.res, Some(1080));
        let group = crate::scrape::parsing::urls::embedded_player_provider("https://voe.sx/e/b").unwrap();
        assert!(matches!(&sources[1].target, PlaybackTarget::Embed { provider, url } if provider == group && url == "https://voe.sx/e/b"));

        let offers = offers_from_sources(sources);
        assert_eq!(offers[0].resolution, Some(1080));
        assert!(!offers[0].embed);
        assert_eq!(offers[0].referer.as_deref(), Some("https://d.myseed.tv/"));
        assert!(offers[1].embed);
        assert_eq!(offers[1].server.as_deref(), Some("voe.sx"));
    }

    #[test]
    fn browse_paths_cover_categories_types_and_pages() {
        assert_eq!(category_path(None, 1, None).unwrap(), "/recently/");
        assert_eq!(category_path(None, 3, None).unwrap(), "/recently/page/3/");
        assert_eq!(category_path(Some("movies"), 2, None).unwrap(), "/category/foreign-movies/page/2/");
        assert_eq!(category_path(Some("series"), 1, None).unwrap(), "/category/foreign-series/");
        assert_eq!(
            category_path(Some("movies"), 2, Some("netflix/netflix-movies")).unwrap(),
            "/category/netflix/netflix-movies/page/2/"
        );
        assert_eq!(category_path(None, 1, Some(CATEGORIES[8].0)).unwrap(), format!("/category/{}/", CATEGORIES[8].0));
        assert!(category_path(Some("anime"), 1, None).is_err());
        assert!(category_path(None, 1, Some("../wp-admin")).is_err());
        assert!(category_path(None, 1, Some("a/b/c")).is_err());
    }

    #[test]
    fn work_urls_are_canonical_and_reject_lookalikes() {
        assert_eq!(work_url(movie_url()).unwrap().as_str(), movie_url());
        assert_eq!(work_url(series_url()).unwrap().as_str(), series_url());
        // Mirror and old domains, raw Arabic and missing slashes all land on
        // the same canonical URL.
        for alias in [
            "https://myseed.sbs/%D9%81%D9%8A%D9%84%D9%85-red-snow-2026-%D9%85%D8%AA%D8%B1%D8%AC%D9%85/",
            "https://arabseed.ink/فيلم-red-snow-2026-مترجم/",
            "https://asd.homes/فيلم-red-snow-2026-مترجم",
            "https://www.myseed.tv/%d9%81%d9%8a%d9%84%d9%85-red-snow-2026-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/",
        ] {
            assert_eq!(work_url(alias).map(|url| url.to_string()).as_deref(), Some(movie_url()), "{alias}");
        }
        let watch = format!("{}watch/", movie_url());
        let download = format!("{}download/", movie_url());
        let paged = format!("{}page/2/", series_url());
        for url in [
            "https://myseed.tv/",
            "https://myseed.tv/movies/",
            "https://myseed.tv/series/",
            "https://myseed.tv/main/",
            "https://myseed.tv/recently/page/2/",
            "https://myseed.tv/category/foreign-movies/",
            "https://myseed.tv/genre/comedy/",
            "https://myseed.tv/release-year/2026/",
            "https://myseed.tv/selary/",
            "https://myseed.tv/find/?word=batman",
            "https://myseed.tv/?p=200000574",
            "https://myseed.tv/vids.php?t=1",
            "https://myseed.tv/wp-content/uploads/a.jpg",
            watch.as_str(),
            download.as_str(),
            paged.as_str(),
            "https://myseed.tv.evil.example/film/",
            "https://d.myseed.tv/film/",
            "http://myseed.tv/film/",
            "https://user@myseed.tv/film/",
            "https://myseed.tv:8443/film/",
            "https://myseed.tv/film/#x",
        ] {
            assert!(work_url(url).is_none(), "unexpectedly accepted {url}");
        }
        assert_eq!(
            watch_url(&work_url(movie_url()).unwrap()).as_str(),
            format!("{}watch/", movie_url())
        );
    }

    #[test]
    fn episode_posts_use_the_stable_parent_series_identity() {
        let document = Document::from(EPISODE);
        let parent = parent_series_page(&document).expect("episode breadcrumb has its series");
        assert_eq!(parent.as_str(), series_url());
        let episode = parse_work(episode_url(), EPISODE).expect("episode is detected as a series");
        assert_eq!(episode.kind, MediaKind::Series);
        assert_ne!(episode.id, work_id(&parent));
    }

    #[test]
    fn numbers_read_labels_slugs_and_ordinals() {
        assert_eq!(episode_number("مسلسل X مترجم – الحلقة 10", "https://myseed.tv/x/"), Some(10));
        assert_eq!(episode_number("", "https://myseed.tv/x-s5-eps12/"), Some(12));
        assert_eq!(episode_number("الحلقة ٤", "https://myseed.tv/x/"), Some(4));
        assert_eq!(episode_number("الحلقة الاخيرة", "https://myseed.tv/x/"), None);
        assert_eq!(season_number("الموسم الخامس مترجم"), Some(5));
        assert_eq!(season_number("الموسم-الثاني-عشر"), Some(12));
        assert_eq!(season_number("الموسم 3"), Some(3));
        assert_eq!(season_number("مسلسل حب أسود"), None);
        assert_eq!(lower_escapes("/%D9%81-a%2Fb"), "/%d9%81-a%2fb");
    }

    #[test]
    fn images_must_be_site_uploads() {
        assert!(image_url("https://myseed.sbs/wp-content/uploads/a.webp").is_some());
        for host in ALIAS_HOSTS {
            assert!(image_url(&format!("https://{host}/wp-content/uploads/a.webp")).is_some(), "{host}");
            assert!(is_image_host(host), "{host}");
        }
        assert!(image_url("data:,").is_none());
        assert!(image_url("https://evil.example/wp-content/uploads/a.webp").is_none());
        assert!(image_url("https://myseed.tv/wp-content/themes/MySeed/assets/img/no-image.jpg").is_none());
        assert!(is_image_host("myseed.tv") && is_image_host("myseed.sbs") && !is_image_host("d.myseed.tv"));
    }

    #[test]
    fn entry_reports_arabseed_capabilities() {
        let entry = ArabSeedAdapter.entry();
        assert_eq!(entry.id, ARABSEED_PROVIDER_ID);
        assert_eq!(entry.name, "ArabSeed");
        assert!(entry.capabilities.movies && entry.capabilities.series);
        assert!(!entry.capabilities.anime && !entry.capabilities.subtitles);
        assert!(entry.capabilities.servers && entry.capabilities.embeds);
    }

    #[test]
    fn provider_flag_is_on_by_default() {
        if std::env::var(ENABLE_FLAG).is_err() {
            assert!(provider_enabled());
        }
    }

    #[tokio::test]
    #[ignore = "requires live myseed.tv"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        assert!(home.warnings.is_empty(), "{:?}", home.warnings);
        let movie_card = home
            .rails
            .iter()
            .flat_map(|rail| rail.items.iter())
            .find(|card| !card.url.contains("/selary/") && card.episode.is_none())
            .expect("live home has a movie card");
        let movie = fetch_detail(&movie_card.url).await.expect("live movie parses");
        assert_eq!(movie.work.kind, MediaKind::Movie, "{}", movie.work.url);
        assert!(!movie.work.image.is_empty());
        let movie_sources = fetch_episode(&movie_card.url).await.expect("live movie servers parse");
        for source in &movie_sources.sources {
            eprintln!("movie: {} {:?} referer={:?} {}", source.server_id, source.target, source.referer, source.label);
        }
        assert!(
            movie_sources
                .sources
                .iter()
                .any(|source| matches!(source.target, PlaybackTarget::Direct { .. })),
            "no movie server plays in the app player"
        );
        // The file only answers with the player Referer; the `stream`
        // protocol adds it and serves the first byte range.
        let file = movie_sources
            .sources
            .iter()
            .find(|source| source.proxied && source.mime.as_deref() == Some("video/mp4"))
            .expect("a proxied MySeed file");
        let request = tauri::http::Request::builder()
            .uri(format!("http://stream.localhost/{}", urlencoding::encode(&file.src)))
            .header("range", "bytes=0-")
            .body(Vec::new())
            .unwrap();
        let response = crate::providers::embeds::stream_protocol_response(request).await;
        eprintln!("stream protocol {} -> {} ({} bytes)", file.src, response.status(), response.body().len());
        assert_eq!(response.status(), 206, "{}", String::from_utf8_lossy(response.body()));
        assert!(response.headers().contains_key("content-range"));
        // A seek asks for a range in the middle of the file.
        let seek = tauri::http::Request::builder()
            .uri(format!("http://stream.localhost/{}", urlencoding::encode(&file.src)))
            .header("range", "bytes=50000000-")
            .body(Vec::new())
            .unwrap();
        let seek = crate::providers::embeds::stream_protocol_response(seek).await;
        assert_eq!(seek.status(), 206, "{}", String::from_utf8_lossy(seek.body()));
        let range = seek.headers()["content-range"].to_str().unwrap().to_owned();
        assert!(range.starts_with("bytes 50000000-"), "{range}");

        let series_card = home
            .rails
            .iter()
            .flat_map(|rail| rail.items.iter())
            .find(|card| card.url.contains("/selary/"))
            .expect("live home has a series card");
        let series = fetch_detail(&series_card.url).await.expect("live series parses");
        assert_eq!(series.work.kind, MediaKind::Series);
        assert!(!series.seasons.is_empty());
        assert!(!series.episodes.is_empty());
        eprintln!(
            "series {}: {} seasons, {} episodes",
            series.work.title,
            series.seasons.len(),
            series.episodes.len()
        );
        let episode = fetch_episode(&series.episodes[0].url).await.expect("live episode servers parse");
        for source in &episode.sources {
            eprintln!("episode: {} {:?} {}", source.server_id, source.target, source.label);
        }
        assert!(!episode.sources.is_empty());

        let results = fetch_search("batman").await.expect("live search parses");
        assert!(!results.is_empty());
        assert!(fetch_search("zzqqxxnotfound").await.expect("live empty search parses").is_empty());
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
}
