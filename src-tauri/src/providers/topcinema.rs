//! TopCinema (topcinema.guru) provider adapter.
//!
//! TopCinema is a server-rendered WordPress site with Arabic movie and series
//! pages. Playback is iframe-only: every `li[data-watch]` entry is a third-party
//! embed, and the page never exposes a direct MP4/HLS URL. This module maps the
//! site into the shared provider contracts and leaves all host checks to the
//! embedded-player allowlist from #189.
//!
//! The provider is registered only when `ANIME3RB_ENABLE_TOPCINEMA_PROVIDER` is
//! set. A missing container is treated as a layout change and returned as an
//! error instead of an empty result.

use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer,
    ProviderAdapter, ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::{Anime, Card, Episode, EpisodeData, Home, Rail, Season};
use dom_query::{Document, Selection};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use tauri::AppHandle;

pub const TOPCINEMA_PROVIDER_ID: &str = "topcinema";
const BASE: &str = "https://topcinema.guru";
const MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn client() -> Result<&'static reqwest::Client, String> {
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                // Detail links are canonical and include their trailing slash;
                // refusing redirects keeps a hostile page from bouncing the
                // request to another host.
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(UA)
                .connect_timeout(std::time::Duration::from_secs(8))
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn layout_changed(flow: &'static str, expected: &'static str) -> String {
    format!("TopCinema provider layout changed while parsing {flow}; expected {expected}.")
}

/// TopCinema ships behind an opt-in flag until the third-party embeds are
/// verified end to end. Leaving the flag unset keeps it invisible.
pub fn provider_enabled() -> bool {
    std::env::var("ANIME3RB_ENABLE_TOPCINEMA_PROVIDER")
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes"
            )
        })
        .unwrap_or(false)
}

fn decode(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_owned())
}

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn site_url(value: &str) -> Option<reqwest::Url> {
    let parsed = reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&format!("{BASE}{value}")))
        .ok()?;
    if parsed.scheme() != "https"
        || !matches!(
            parsed.host_str(),
            Some("topcinema.guru" | "www.topcinema.guru")
        )
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port_or_known_default() != Some(443)
        || parsed.fragment().is_some()
    {
        return None;
    }
    Some(parsed)
}

/// Accept only canonical TopCinema post URLs. Category, asset, feed and search
/// URLs are navigation, not works.
fn work_url(value: &str) -> Option<reqwest::Url> {
    let parsed = site_url(value)?;
    if parsed.query().is_some() {
        return None;
    }
    let path = parsed.path();
    if path == "/"
        || path.starts_with("/wp-content")
        || path.starts_with("/wp-json")
        || path.starts_with("/category/")
        || path.starts_with("/feed/")
        || path.starts_with("/search/")
        || path.starts_with("/quality/")
        || path.starts_with("/language/")
        || path.starts_with("/tag/")
        || path.starts_with("/author/")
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
    (!trimmed.contains('/')).then_some(parsed)
}

fn work_id(url: &reqwest::Url) -> String {
    let path = url.path().trim_matches('/');
    match path.strip_prefix("series/") {
        Some(slug) => format!("{TOPCINEMA_PROVIDER_ID}:series:{slug}"),
        None => format!("{TOPCINEMA_PROVIDER_ID}:{path}"),
    }
}

fn absolute_site_url(value: &str) -> Option<String> {
    site_url(value).map(|url| url.to_string())
}

fn text_of(node: &Selection<'_>) -> String {
    clean_text(&node.text().to_string())
}

fn first_text(document: &Document, selector: &str) -> Option<String> {
    document
        .select(selector)
        .iter()
        .next()
        .map(|node| text_of(&node))
        .filter(|text| !text.is_empty())
}

fn first_attr(document: &Document, selector: &str, attribute: &str) -> Option<String> {
    document
        .select(selector)
        .iter()
        .next()
        .and_then(|node| node.attr(attribute).map(|value| value.to_string()))
        .filter(|value| !value.is_empty())
}

fn poster(document: &Document) -> String {
    if let Some(value) = first_attr(document, "meta[itemprop='image']", "content")
        .or_else(|| first_attr(document, "meta[property='og:image']", "content"))
    {
        if let Some(url) = absolute_site_url(&value) {
            return url;
        }
    }
    if let Some(style) = first_attr(document, "wecima[style]", "style") {
        if let Some(start) = style.find("--img:url(") {
            let rest = &style[start + "--img:url(".len()..];
            if let Some(end) = rest.find(')') {
                if let Some(url) = absolute_site_url(rest[..end].trim()) {
                    return url;
                }
            }
        }
    }
    first_attr(
        document,
        ".Poster--Single-begin img, .Single-begin img",
        "src",
    )
    .and_then(|value| absolute_site_url(&value))
    .unwrap_or_default()
}

fn genres(document: &Document) -> Vec<String> {
    let mut values = Vec::new();
    for link in document
        .select(".Terms--Content--Single-begin a[href]")
        .iter()
    {
        let Some(href) = link.attr("href") else {
            continue;
        };
        if !href.contains("/category/") {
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
    // Match the season/episode block itself. Scanning for any `/series/` link
    // would misclassify a movie page that links to a related series.
    document
        .select("singlesection.Series--Section, .EpisodesList")
        .iter()
        .next()
        .is_some()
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
        "h1[itemprop='name'], .Title--Content--Single-begin h1, h1.PostTitle",
    )
    .ok_or_else(|| layout_changed("detail", "a post title in h1[itemprop='name']"))?;
    let description = first_attr(&document, "meta[itemprop='description']", "content")
        .map(|value| clean_text(&value))
        .filter(|value| !value.is_empty())
        .or_else(|| first_text(&document, ".StoryMovieContent"))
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

fn parse_cards(html: &str, flow: &'static str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    if document
        .select(".Grid--WecimaPosts, .wc-search-results-grid")
        .iter()
        .next()
        .is_none()
    {
        return Err(layout_changed(flow, "a Grid--WecimaPosts listing"));
    }

    let mut cards: Vec<Card> = Vec::new();
    for item in document.select(".GridItem").iter() {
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
            .select("strong.hasyear")
            .iter()
            .next()
            .map(|node| text_of(&node))
            .filter(|value| !value.is_empty())
            .or_else(|| link.attr("title").map(|value| clean_text(&value)))
            .or_else(|| Some(text_of(&link)))
            .filter(|value| !value.is_empty());
        let Some(name) = title else {
            continue;
        };
        let image = item
            .select("[data-bg]")
            .iter()
            .next()
            .and_then(|node| node.attr("data-bg").map(|value| value.to_string()))
            .or_else(|| {
                item.select("img[src]")
                    .iter()
                    .next()
                    .and_then(|node| node.attr("src").map(|value| value.to_string()))
            })
            .and_then(|value| absolute_site_url(&value))
            .unwrap_or_default();
        cards.push(Card {
            name,
            url: url.to_string(),
            image,
            episode: None,
        });
    }

    if cards.is_empty()
        && document
            .select(".wc-search-empty, .NoSearchResults")
            .iter()
            .next()
            .is_none()
    {
        return Err(layout_changed(flow, "at least one post card"));
    }
    Ok(cards)
}

fn category_url(kind: &str, page: u32, genre: Option<&str>) -> Result<String, String> {
    if !matches!(kind, "movies" | "series") {
        return Err("Unsupported TopCinema catalog type".to_owned());
    }
    let mut path = format!("/category/{kind}/");
    if let Some(genre) = genre.map(str::trim).filter(|value| !value.is_empty()) {
        if !genre.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '%')
        }) {
            return Err("Unsupported TopCinema genre filter".to_owned());
        }
        path.push_str(genre.trim_matches('/'));
        path.push('/');
    }
    if page > 1 {
        path.push_str(&format!("page/{page}/"));
    }
    Ok(path)
}

async fn get_page(path: &str) -> Result<String, String> {
    let url = site_url(path).ok_or_else(|| "Unsupported TopCinema request URL".to_owned())?;
    let response = client()?
        .get(url)
        .header("accept", "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|error| format!("TopCinema request failed: {error}"))?;
    if response
        .content_length()
        .is_some_and(|length| length > MAX_PAGE_BYTES as u64)
    {
        return Err("TopCinema response exceeds the 4 MiB limit".to_owned());
    }
    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("TopCinema response could not be read: {error}"))?;
    if bytes.len() > MAX_PAGE_BYTES {
        return Err("TopCinema response exceeds the 4 MiB limit".to_owned());
    }
    if !status.is_success() {
        return Err(format!("TopCinema request failed with HTTP {status}"));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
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

fn parse_episodes(document: &Document, work: &MediaWork) -> Result<Vec<Episode>, String> {
    let list = document.select(".EpisodesList");
    if list.iter().next().is_none() {
        return Ok(Vec::new());
    }

    let mut episodes: Vec<Episode> = Vec::new();
    for link in list.select("a[href]").iter() {
        let Some(href) = link.attr("href") else {
            continue;
        };
        let Some(url) = work_url(&href) else {
            continue;
        };
        let label = link
            .select("episodetitle")
            .iter()
            .next()
            .map(|node| text_of(&node))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| text_of(&link));
        let Some(number) = episode_number(&label, url.as_str()) else {
            continue;
        };
        let season = season_number(url.as_str());
        if episodes
            .iter()
            .any(|episode| episode.number == number && episode.season_number == Some(season))
        {
            continue;
        }
        let season_id = format!("{}:season:{season}", work.id);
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

    if episodes.is_empty() {
        return Err(layout_changed(
            "series detail",
            "at least one episode in EpisodesList",
        ));
    }
    episodes.sort_by_key(|episode| (episode.season_number, episode.number));
    Ok(episodes)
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

fn parse_detail(url: &str, html: &str) -> Result<Anime, String> {
    let document = Document::from(html);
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
            let mut episodes = parse_episodes(&document, &work)?;
            if episodes.is_empty() {
                if work.url.starts_with(BASE) && url.contains("/series/") {
                    return Err(layout_changed("series detail", "an EpisodesList block"));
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

fn parse_servers(html: &str) -> Result<Vec<Source>, String> {
    let document = Document::from(html);
    // The theme has used `.WatchServers`, `.WatchArea` and `.WatchServersList`
    // for the same list. Require one of them, then take every data-watch entry
    // so no server is silently dropped.
    let has_container = document
        .select(".WatchServers, .WatchArea, .WatchServersList")
        .iter()
        .next()
        .is_some();
    if !has_container {
        return Err(layout_changed(
            "playback",
            "a WatchServers/WatchArea container with li[data-watch] servers",
        ));
    }

    let mut sources: Vec<Source> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for item in document.select("li[data-watch]").iter() {
        let Some(raw) = item.attr("data-watch") else {
            continue;
        };
        let Some(url) = embed_url(&raw) else {
            skipped.push("invalid embed URL".to_owned());
            continue;
        };
        if crate::scrape::parsing::urls::embedded_player_provider(url.as_str())
            != Some(TOPCINEMA_PROVIDER_ID)
        {
            // The site rotates third-party hosts; an unreviewed host must never
            // reach the iframe. Keep the reviewed servers and report the rest.
            skipped.push(url.host_str().unwrap_or_default().to_owned());
            continue;
        }
        let host = url.host_str().unwrap_or_default().to_owned();
        let label = item
            .select("span.wc-server-name")
            .iter()
            .next()
            .map(|node| text_of(&node))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| host.clone());
        sources.push(Source {
            label: label.clone(),
            res: None,
            premium: false,
            src: url.to_string(),
            provider_id: TOPCINEMA_PROVIDER_ID.to_owned(),
            server_id: host.clone(),
            server_name: label,
            target: PlaybackTarget::Embed {
                url: url.to_string(),
                provider: TOPCINEMA_PROVIDER_ID.to_owned(),
            },
            mime: None,
            headers: BTreeMap::new(),
            referer: None,
            subtitles: Vec::new(),
            audio_tracks: Vec::new(),
            transcript: None,
        });
    }

    if sources.is_empty() {
        return Err(if skipped.is_empty() {
            layout_changed("playback", "at least one valid HTTPS li[data-watch] server")
        } else {
            format!(
                "TopCinema playback exposed no allowlisted HTTPS embed servers; skipped: {}.",
                skipped.join(", ")
            )
        });
    }
    Ok(sources)
}

fn offers_from_sources(sources: Vec<Source>) -> Vec<PlaybackOffer> {
    sources
        .into_iter()
        .map(|source| {
            let server = reqwest::Url::parse(&source.src)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned));
            PlaybackOffer {
                label: source.label,
                resolution: None,
                url: source.src,
                mime: None,
                headers: source.headers,
                referer: source.referer,
                server,
                embed: true,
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
    for kind in types {
        let path = category_url(kind, page, genre.as_deref())?;
        let html = get_page(&path).await?;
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

async fn fetch_detail(url: &str) -> Result<Anime, String> {
    if work_url(url).is_none() {
        return Err("Unsupported TopCinema work URL".to_owned());
    }
    let html = get_page(url).await?;
    parse_detail(url, &html)
}

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    if work_url(url).is_none() {
        return Err("Unsupported TopCinema playback URL".to_owned());
    }
    let html = get_page(url).await?;
    let sources = parse_servers(&html)?;
    let document = Document::from(html.as_str());
    let poster = poster(&document);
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
    const EPISODE: &str = include_str!("../../tests/fixtures/topcinema/episode.html");

    fn movie_url() -> &'static str {
        "https://topcinema.guru/%d9%85%d8%b4%d8%a7%d9%87%d8%af%d8%a9-%d9%88%d8%aa%d8%ad%d9%85%d9%8a%d9%84-%d9%81%d9%8a%d9%84%d9%85-harry-potter-and-the-chamber-of-secrets-2002-%d9%85%d8%aa%d8%b1%d8%ac%d9%85-hd/"
    }

    fn series_url() -> &'static str {
        "https://topcinema.guru/series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-death-inc/"
    }

    fn episode_url() -> &'static str {
        "https://topcinema.guru/%d9%85%d8%b4%d8%a7%d9%87%d8%af%d8%a9-%d9%88%d8%aa%d8%ad%d9%85%d9%8a%d9%84-%d9%85%d8%b3%d9%84%d8%b3%d9%84-death-inc-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-4-%d8%a7%d9%84%d8%b1%d8%a7%d8%a8%d8%b9%d8%a9/"
    }

    #[test]
    fn category_and_search_cards_keep_absolute_urls_and_artwork() {
        let cards = parse_cards(CATEGORY, "category").expect("category parses");
        assert_eq!(cards.len(), 4);
        assert_eq!(
            cards[0].name,
            "مشاهدة وتحميل فيلم Harry Potter and the Chamber of Secrets 2002 مترجم HD"
        );
        assert_eq!(cards[0].url, movie_url());
        assert_eq!(
            cards[0].image,
            "https://topcinema.guru/wp-content/uploads/2026/12/82fccaeff-1.jpg"
        );
        assert!(cards
            .iter()
            .all(|card| card.url.starts_with("https://topcinema.guru/")));

        let results = parse_cards(SEARCH, "search").expect("search parses");
        assert_eq!(results.len(), 5);
        assert!(results.iter().all(|card| !card.url.contains("/category/")));
        assert!(parse_cards(SEARCH_EMPTY, "search")
            .expect("empty search parses")
            .is_empty());
    }

    #[test]
    fn missing_or_changed_listing_containers_are_reported() {
        let error = parse_cards("<html><body><p>new layout</p></body></html>", "search")
            .expect_err("missing grid must fail");
        assert!(error.contains("layout changed"), "{error}");

        let error = parse_cards(
            "<html><body><div class='Grid--WecimaPosts'></div></body></html>",
            "search",
        )
        .expect_err("empty grid must fail");
        assert!(error.contains("layout changed"), "{error}");
    }

    #[test]
    fn movie_detail_maps_metadata_and_one_playback_item() {
        let detail = parse_detail(movie_url(), MOVIE).expect("movie parses");
        assert_eq!(detail.work.provider, TOPCINEMA_PROVIDER_ID);
        assert_eq!(detail.work.kind, MediaKind::Movie);
        assert_eq!(
            detail.work.title,
            "مشاهدة وتحميل فيلم Harry Potter and the Chamber of Secrets 2002 مترجم HD"
        );
        assert_eq!(detail.work.genres, vec!["افلام اجنبية"]);
        assert!(detail.work.image.ends_with("82fccaeff-1.jpg"));
        assert!(!detail.work.description.is_empty());
        let item = detail.playback_item.expect("movie has an item");
        assert_eq!(item.number, 1);
        assert_eq!(item.url, movie_url());
        assert!(detail.episodes.is_empty());
        assert!(detail.seasons.is_empty());
    }

    #[test]
    fn series_detail_builds_seasons_and_deduplicates_episodes() {
        let detail = parse_detail(series_url(), SERIES).expect("series parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert!(detail.playback_item.is_none());
        // The recorded list repeats episodes 8, 7 and 6; only unique
        // (season, number) pairs remain, and season 3 keeps its own episode 6.
        assert_eq!(detail.episodes.len(), 4);
        assert_eq!(detail.episodes[0].number, 6);
        assert_eq!(detail.episodes[0].name, "الحلقة 6");
        assert_eq!(detail.episodes[0].season_number, Some(1));
        assert_eq!(detail.episodes[3].number, 6);
        assert_eq!(detail.episodes[3].season_number, Some(3));
        assert_eq!(detail.seasons.len(), 2);
        assert_eq!(detail.seasons[0].number, 1);
        assert_eq!(detail.seasons[0].episodes.len(), 3);
        assert_eq!(detail.seasons[1].number, 3);
        assert_eq!(detail.seasons[1].episodes.len(), 1);
    }

    #[test]
    fn movie_pages_that_link_to_a_related_series_stay_movies() {
        let html = format!(
            "{MOVIE}<a href=\"https://topcinema.guru/series/%d9%85%d8%b3%d9%84%d8%b3%d9%84-death-inc/\">related</a>"
        );
        let detail = parse_detail(movie_url(), &html).expect("movie parses");
        assert_eq!(detail.work.kind, MediaKind::Movie);
    }

    #[test]
    fn episode_page_exposes_every_server_as_an_embed_with_its_label() {
        let detail = parse_detail(episode_url(), EPISODE).expect("episode parses");
        assert_eq!(detail.work.kind, MediaKind::Series);
        assert!(detail.work.title.contains("Death Inc"));
        let sources = parse_servers(EPISODE).expect("servers parse");
        assert_eq!(sources.len(), 16);
        assert!(sources
            .iter()
            .all(|source| source.provider_id == TOPCINEMA_PROVIDER_ID));
        assert!(sources.iter().all(|source| matches!(
            &source.target,
            PlaybackTarget::Embed { provider, .. } if provider == TOPCINEMA_PROVIDER_ID
        )));
        assert!(sources.iter().all(|source| source.mime.is_none()));
        assert!(sources.iter().all(|source| source.res.is_none()));
        assert_eq!(sources[0].label, "mp5.okhd.site");
        assert_eq!(
            sources[0].src,
            "https://mp5.okhd.site/embed-6vmsvu62usaz.html"
        );
        assert!(sources.iter().any(|source| source.label == "سيرفر 11"));
        assert!(sources.iter().any(|source| source.label == "سيرفر 15"));
    }

    #[test]
    fn movie_pages_expose_their_servers_too() {
        let sources = parse_servers(MOVIE).expect("movie servers parse");
        assert_eq!(sources.len(), 3);
        assert_eq!(sources[0].label, "mp5.okhd.site");
        assert_eq!(
            sources[0].src,
            "https://mp5.okhd.site/embed-ycxtu8po3gl3.html"
        );
        let offers = offers_from_sources(sources);
        assert!(offers.iter().all(|offer| offer.embed));
        assert_eq!(offers.len(), 3);
    }

    #[test]
    fn offers_never_claim_direct_playback() {
        let offers = offers_from_sources(parse_servers(EPISODE).expect("servers parse"));
        assert_eq!(offers.len(), 16);
        assert!(offers.iter().all(|offer| offer.embed));
        assert!(offers.iter().all(|offer| offer.mime.is_none()));
        assert!(offers.iter().all(|offer| offer.resolution.is_none()));
        assert_eq!(offers[0].server.as_deref(), Some("mp5.okhd.site"));
        assert_eq!(offers[0].label, "mp5.okhd.site");
    }

    #[test]
    fn missing_watch_servers_or_invalid_embeds_are_reported() {
        let error = parse_servers("<html><body><p>no players</p></body></html>")
            .expect_err("missing container must fail");
        assert!(error.contains("layout changed"), "{error}");

        let error = parse_servers(
            r#"<div class="WatchServers"><ul><li data-watch="http://insecure.example/e/1"><span class="wc-server-name">Bad</span></li></ul></div>"#,
        )
        .expect_err("no valid embed must fail");
        assert!(error.contains("no allowlisted HTTPS embed servers"), "{error}");

        let error = parse_servers(
            r#"<div class="WatchServers"><ul><li data-watch="https://attacker.example/e/1"><span class="wc-server-name">Unknown</span></li></ul></div>"#,
        )
        .expect_err("only unknown hosts must fail");
        assert!(error.contains("skipped: attacker.example"), "{error}");
    }

    #[test]
    fn unreviewed_hosts_are_skipped_but_reviewed_servers_still_play() {
        let sources = parse_servers(
            r#"<div class="WatchServers"><ul>
                <li data-watch="https://attacker.example/e/1"><span class="wc-server-name">Unknown</span></li>
                <li data-watch="https://voe.sx/e/known"><span class="wc-server-name">Voe</span></li>
            </ul></div>"#,
        )
        .expect("reviewed server survives");
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].label, "Voe");
        assert_eq!(sources[0].src, "https://voe.sx/e/known");
    }

    #[test]
    fn watch_area_container_and_every_data_watch_entry_are_kept() {
        let sources = parse_servers(
            r#"<div class="WatchArea active"><ul>
                <li data-watch="https://voe.sx/e/first"><span class="wc-server-name">Voe</span></li>
                <li data-watch="https://voe.sx/e/first"><span class="wc-server-name">سيرفر 2</span></li>
            </ul></div>"#,
        )
        .expect("WatchArea servers parse");
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].label, "Voe");
        assert_eq!(sources[1].label, "سيرفر 2");
        assert!(sources.iter().all(|source| matches!(
            &source.target,
            PlaybackTarget::Embed { provider, .. } if provider == TOPCINEMA_PROVIDER_ID
        )));
    }

    #[test]
    fn pagination_builds_page_urls_and_rejects_unknown_types() {
        assert_eq!(
            category_url("movies", 1, None).unwrap(),
            "/category/movies/"
        );
        assert_eq!(
            category_url("movies", 2, None).unwrap(),
            "/category/movies/page/2/"
        );
        assert_eq!(
            category_url("series", 3, None).unwrap(),
            "/category/series/page/3/"
        );
        assert_eq!(
            category_url("movies", 2, Some("%d8%a7%d9%81%d9%84%d8%a7%d9%85")).unwrap(),
            "/category/movies/%d8%a7%d9%81%d9%84%d8%a7%d9%85/page/2/"
        );
        assert!(category_url("anime", 1, None).is_err());
        assert!(category_url("movies", 1, Some("bad/segment")).is_err());
    }

    #[test]
    fn work_urls_are_canonical_and_reject_lookalikes() {
        assert!(work_url(movie_url()).is_some());
        assert!(work_url(series_url()).is_some());
        assert!(work_url(episode_url()).is_some());
        for url in [
            "https://topcinema.guru/category/movies/",
            "https://topcinema.guru/wp-content/uploads/a.jpg",
            "https://topcinema.guru/feed/",
            "https://topcinema.guru/?s=batman",
            "https://topcinema.guru.evil.example/film/",
            "http://topcinema.guru/film/",
            "https://user@topcinema.guru/film/",
            "https://topcinema.guru:8443/film/",
            "https://topcinema.guru/film/#fragment",
        ] {
            assert!(work_url(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn episode_numbers_accept_arabic_indic_digits_and_skip_unparseable_entries() {
        assert_eq!(
            episode_number("الحلقة 12", "https://topcinema.guru/x/"),
            Some(12)
        );
        assert_eq!(
            episode_number("الحلقة ٤", "https://topcinema.guru/x/"),
            Some(4)
        );
        assert_eq!(
            episode_number(
                "",
                "https://topcinema.guru/%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-7/"
            ),
            Some(7)
        );
        assert_eq!(
            episode_number("الحلقة الاخيرة", "https://topcinema.guru/x/"),
            None
        );
    }

    #[test]
    fn season_numbers_come_from_the_episode_slug_and_default_to_one() {
        assert_eq!(season_number("https://topcinema.guru/x-%d8%a7%d9%84%d9%85%d9%88%d8%b3%d9%85-%d8%a7%d9%84%d8%ab%d8%a7%d9%86%d9%8a-%d8%a7-4/"), 2);
        assert_eq!(season_number("https://topcinema.guru/x/"), 1);
    }

    #[test]
    fn episode_numbers_use_only_the_number_right_after_the_marker() {
        let page = "https://topcinema.guru/x/";
        assert_eq!(episode_number("الحلقة 7 الموسم 2", page), Some(7));
        assert_eq!(episode_number("الحلقة 12.5", page), Some(12));
        assert_eq!(episode_number("الحلقة الاخيرة 1080p", page), None);
        assert_eq!(
            episode_number("", "https://topcinema.guru/انمي-x-الحلقة-7-مترجمة-1080p/"),
            Some(7)
        );
    }

    #[test]
    fn season_numbers_read_whole_ordinals_and_digits() {
        let season = |slug: &str| season_number(&format!("https://topcinema.guru/x-{slug}-الحلقة-1/"));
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
    #[ignore = "requires live topcinema.guru; run manually or from the live smoke workflow"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        let movies = &home.rails[0].items;
        assert!(!movies.is_empty());
        let movie = fetch_detail(&movies[0].url).await.expect("live movie parses");
        assert_eq!(movie.work.kind, MediaKind::Movie);
        assert!(movie.playback_item.is_some());
        let movie_servers = fetch_episode(&movies[0].url)
            .await
            .expect("live movie servers parse");
        assert!(!movie_servers.sources.is_empty());

        let series_card = &home
            .rails
            .iter()
            .find(|rail| rail.title == "Series")
            .expect("live home has a Series rail")
            .items[0];
        let series = fetch_detail(&series_card.url)
            .await
            .expect("live episode detail parses");
        assert_eq!(series.work.kind, MediaKind::Series);
        assert!(!series.episodes.is_empty());
        let episode = fetch_episode(&series.episodes[0].url)
            .await
            .expect("live episode servers parse");
        assert!(!episode.sources.is_empty());

        assert!(!fetch_search("death").await.expect("live search parses").is_empty());
        assert!(!fetch_browse(2, None, Some("movies".to_owned()))
            .await
            .expect("live page 2 parses")
            .items
            .is_empty());
    }

    #[test]
    fn provider_flag_is_off_by_default() {
        // The test runner does not set the opt-in flag.
        if std::env::var("ANIME3RB_ENABLE_TOPCINEMA_PROVIDER").is_err() {
            assert!(!provider_enabled());
        }
    }
}
