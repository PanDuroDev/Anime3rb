//! Ahwak TV (wyn.ahwaktv.net) provider adapter.
//!
//! Ahwak is a server-rendered Arabic site on the Echo/Medoo "ahwak" theme.
//! The site map, as of December 2026:
//!
//! - listings: `newvideos.php` (latest), `topvideos.php` (most viewed),
//!   `moslslat.php` (series) and `category.php?cat=<slug>&page=N&sortby=...`.
//!   Search is `search.php?keywords=QUERY`. Listings render
//!   `ul#pm-grid > li` cards; the home page also has a featured carousel.
//! - works: `view-serie.php?name=<slug>` (or `?id=<n>`) lists seasons in
//!   `.SeasonsBox` and episodes in `.SeasonsEpisodesMains`; `watch.php?vid=<ID>`
//!   is one video, either a series episode or a movie.
//! - playback is on `see.php?vid=<ID>`, which lists its servers as
//!   `li[data-embed-url]` tabs only when the request carries the watch page as
//!   Referer. Every server is a third-party iframe; the site exposes no direct
//!   stream URL.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_WYN_PROVIDER=0` hides it.
//! A missing listing or server container is treated as a layout change and
//! returned as an error instead of an empty result.

use crate::scrape::parsing::urls::plain_https;
use crate::providers::site::Site;
use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer, ProviderAdapter,
    ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::{Anime, Card, Episode, EpisodeData, Home, Rail, Season};
use dom_query::{Document, Selection};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::AppHandle;

pub const WYN_PROVIDER_ID: &str = "wyn";
const BASE: &str = "https://wyn.ahwaktv.net";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_WYN_PROVIDER";

pub(crate) const SITE: Site = Site {
    id: WYN_PROVIDER_ID,
    name: "Ahwak TV",
    hosts: &["wyn.ahwaktv.net"],
    image_hosts: &["wyn.ahwaktv.net"],
    max_page_bytes: 4 * 1024 * 1024,
};

/// The browse types besides categories.
const TYPES: [(&str, &str); 3] = [
    ("latest", "Latest episodes"),
    ("top", "Most viewed"),
    ("series", "Series"),
];

/// The theme's category sort links, in the order the site shows them.
const SORTS: [(&str, &str); 4] = [
    ("date", "Latest"),
    ("views", "Views"),
    ("rating", "Rating"),
    ("title", "Title"),
];

fn layout_changed(flow: &'static str, expected: &'static str) -> String {
    SITE.layout_changed(flow, expected)
}

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn ascii_digit(character: char) -> Option<char> {
    match character {
        '0'..='9' => Some(character),
        '\u{0660}'..='\u{0669}' => char::from_u32(character as u32 - 0x0660 + 0x30),
        '\u{06f0}'..='\u{06f9}' => char::from_u32(character as u32 - 0x06f0 + 0x30),
        _ => None,
    }
}

/// The first run of digits in `value`, Arabic-Indic digits included.
fn digits(value: &str) -> Option<u32> {
    let number: String = value.chars().filter_map(ascii_digit).collect();
    number.parse().ok()
}

/// The episode number written after the last "الحلقة" in a card title.
fn episode_number(title: &str) -> Option<u32> {
    let (_, rest) = title.rsplit_once("الحلقة")?;
    let number: String = rest
        .chars()
        .skip_while(|character| ascii_digit(*character).is_none())
        .map_while(ascii_digit)
        .collect();
    number.parse().ok().filter(|number| *number > 0)
}

fn site_url(value: &str) -> Option<reqwest::Url> {
    let relative = if value.starts_with('/') {
        format!("{BASE}{value}")
    } else {
        format!("{BASE}/{value}")
    };
    let parsed = reqwest::Url::parse(value)
        .or_else(|_| reqwest::Url::parse(&relative))
        .ok()?;
    if !plain_https(&parsed)
        || !matches!(parsed.host_str(), Some("wyn.ahwaktv.net"))
    {
        return None;
    }
    Some(parsed)
}

fn absolute_site_url(value: &str) -> Option<String> {
    site_url(value).map(|url| url.to_string())
}

fn first_text(document: &Document, selectors: &[&str]) -> Option<String> {
    selectors.iter().find_map(|selector| {
        document
            .select(selector)
            .iter()
            .map(|node| clean_text(&node.text().to_string()))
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

/// Series identity: `?name=<slug>` and `?id=<n>` address the same page but
/// have no canonical link, so each URL form keeps its own work id.
#[derive(Clone, Debug, PartialEq, Eq)]
enum SerieKey {
    Name(String),
    Id(String),
}

impl SerieKey {
    fn work_id(&self) -> String {
        match self {
            Self::Name(name) => format!("{WYN_PROVIDER_ID}:series:{}", urlencoding::encode(name)),
            Self::Id(id) => format!("{WYN_PROVIDER_ID}:series:id-{id}"),
        }
    }

    fn url(&self) -> String {
        match self {
            Self::Name(name) => format!("{BASE}/view-serie.php?name={}", urlencoding::encode(name)),
            Self::Id(id) => format!("{BASE}/view-serie.php?id={id}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Page {
    Serie(SerieKey),
    Watch(String),
}

/// Most series are named in Arabic. The same letters are accepted by
/// `WYN_SERIES_NAME` in src/lib/provider-definitions.ts.
fn serie_name(value: &str) -> bool {
    (1..=160).contains(&value.chars().count())
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric()
                || matches!(
                    character,
                    '-' | '_'
                        | '\u{00C0}'..='\u{024F}'
                        | '\u{0600}'..='\u{06FF}'
                        | '\u{0750}'..='\u{077F}'
                )
        })
}

fn video_id(value: &str) -> bool {
    (4..=40).contains(&value.len())
        && value.chars().all(|character| character.is_ascii_alphanumeric())
}

fn watch_url(vid: &str) -> Option<reqwest::Url> {
    site_url(&format!("{BASE}/watch.php?vid={vid}"))
}

fn see_url(vid: &str) -> Option<reqwest::Url> {
    site_url(&format!("{BASE}/see.php?vid={vid}"))
}

/// The work page a URL names, plus its canonical form.
fn page(value: &str) -> Option<(Page, reqwest::Url)> {
    let parsed = site_url(value)?;
    let query: Vec<(String, String)> = parsed
        .query_pairs()
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    let [pair] = query.as_slice() else {
        return None;
    };
    match parsed.path() {
        "/watch.php" => {
            if pair.0 != "vid" || !video_id(&pair.1) {
                return None;
            }
            Some((Page::Watch(pair.1.clone()), watch_url(&pair.1)?))
        }
        "/view-serie.php" => {
            if pair.0 == "name" {
                if !serie_name(&pair.1) {
                    return None;
                }
                let key = SerieKey::Name(pair.1.clone());
                let url = site_url(&key.url())?;
                return Some((Page::Serie(key), url));
            }
            if pair.0 != "id"
                || !(1..=10).contains(&pair.1.len())
                || !pair.1.chars().all(|character| character.is_ascii_digit())
            {
                return None;
            }
            let key = SerieKey::Id(pair.1.clone());
            let url = site_url(&key.url())?;
            Some((Page::Serie(key), url))
        }
        _ => None,
    }
}

/// The card's own anchor. The theme also links a login modal from each card.
fn card_link(item: &Selection<'_>) -> Option<(reqwest::Url, String)> {
    let mut first = None;
    for anchor in item.select("a[href]").iter() {
        let Some(href) = anchor.attr("href") else {
            continue;
        };
        let Some(url) = site_url(&href) else {
            continue;
        };
        if !matches!(url.path(), "/watch.php" | "/view-serie.php") || page(url.as_str()).is_none() {
            continue;
        }
        let title = anchor
            .attr("title")
            .map(|value| clean_text(&value))
            .filter(|value| !value.is_empty())
            .or_else(|| {
                let text = clean_text(&anchor.text().to_string());
                (!text.is_empty()).then_some(text)
            });
        if let Some(title) = title {
            return Some((url, title));
        }
        first.get_or_insert(url);
    }
    let url = first?;
    let name = item
        .select("h3 a")
        .iter()
        .map(|node| clean_text(&node.text().to_string()))
        .find(|text| !text.is_empty())?;
    Some((url, name))
}

fn card_image(item: &Selection<'_>) -> String {
    item.select("img[data-echo]")
        .iter()
        .find_map(|img| img.attr("data-echo").map(|value| value.to_string()))
        .or_else(|| {
            item.select("img[src]")
                .iter()
                .find_map(|img| img.attr("src").map(|value| value.to_string()))
                .filter(|src| !src.contains("echo-lzld"))
        })
        .and_then(|value| picture(value.trim()))
        .unwrap_or_default()
}

/// A picture of the title itself; the theme's "no thumbnail" file is none.
fn picture(value: &str) -> Option<String> {
    absolute_site_url(value).filter(|url| !url.contains("/templates/"))
}

fn card_from_item(item: &Selection<'_>) -> Option<Card> {
    let (url, name) = card_link(item)?;
    let target = page(url.as_str())?.0;
    let episode = match target {
        Page::Watch(_) => episode_number(&name),
        Page::Serie(_) => None,
    };
    Some(Card {
        name,
        url: url.to_string(),
        image: card_image(item),
        episode,
    })
}

fn dedupe(cards: Vec<Card>) -> Vec<Card> {
    let mut seen = HashSet::new();
    cards
        .into_iter()
        .filter(|card| seen.insert(card.url.clone()))
        .collect()
}

fn cards_in(container: &Selection<'_>) -> Vec<Card> {
    container
        .select("li")
        .iter()
        .filter_map(|item| card_from_item(&item))
        .collect()
}

/// Cards from the first listing container the page uses. The theme keeps the
/// id on browse pages and omits it on the home page's shelves.
fn listing_cards(html: &str, flow: &'static str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    let containers: Vec<Selection<'_>> = document
        .select("ul#pm-grid, ul.pm-ul-browse-videos")
        .iter()
        .collect();
    if containers.is_empty() {
        return Err(layout_changed(flow, "a pm-grid video list"));
    }
    Ok(dedupe(
        containers
            .iter()
            .flat_map(|container| cards_in(container))
            .collect(),
    ))
}

fn parse_video(vid: &str, html: &str) -> Result<MediaWork, String> {
    let document = Document::from(html);
    let title = first_text(&document, &["h1[itemprop='name']", "h1.title", "h1"])
        .ok_or_else(|| layout_changed("watch", "a video title in h1"))?;
    let image = first_attr(&document, "link[itemprop='thumbnailUrl']", "href")
        .or_else(|| first_attr(&document, "meta[property='og:image']", "content"))
        .and_then(|value| absolute_site_url(&value))
        .unwrap_or_default();
    let description = first_attr(&document, "meta[itemprop='description']", "content")
        .or_else(|| first_attr(&document, "meta[name='description']", "content"))
        .map(|value| clean_text(&value))
        .unwrap_or_default();
    Ok(MediaWork {
        id: format!("{WYN_PROVIDER_ID}:video:{vid}"),
        provider: WYN_PROVIDER_ID.to_owned(),
        kind: MediaKind::Movie,
        title,
        url: watch_url(vid)
            .map(|url| url.to_string())
            .unwrap_or_else(|| format!("{BASE}/watch.php?vid={vid}")),
        image,
        description,
        genres: Vec::new(),
    })
}

/// The series page a watch page belongs to, when it is an episode.
fn series_of(document: &Document) -> Option<(SerieKey, reqwest::Url)> {
    let href = first_attr(document, ".pm-series-brief a.pm-poster-img", "href")
        .or_else(|| first_attr(document, ".pm-series-brief a[href*='view-serie.php']", "href"))?;
    match page(&href)? {
        (Page::Serie(key), url) => Some((key, url)),
        (Page::Watch(_), _) => None,
    }
}

fn season_number(container: &Selection<'_>, index: usize) -> u32 {
    container
        .attr("id")
        .and_then(|id| digits(&id))
        .unwrap_or(index as u32 + 1)
}

fn season_title(document: &Document, container: &Selection<'_>, number: u32) -> String {
    let label = container.attr("id").and_then(|id| {
        let pattern = format!("'{id}'");
        document
            .select(".SeasonsBox button.tablinks[onclick]")
            .iter()
            .find(|button| {
                button
                    .attr("onclick")
                    .is_some_and(|onclick| onclick.contains(&pattern))
            })
            .map(|button| clean_text(&button.text().to_string()))
            .filter(|label| !label.is_empty())
    });
    label.unwrap_or_else(|| format!("Season {number}"))
}

fn series_episodes(
    document: &Document,
    work_id: &str,
) -> Result<(Vec<Episode>, Vec<Season>), String> {
    if !document.select(".SeasonsEpisodesMains").exists() {
        return Err(layout_changed(
            "series",
            "a SeasonsEpisodesMains episode list",
        ));
    }
    let tabs: Vec<Selection<'_>> = document
        .select(".SeasonsEpisodesMains .tabcontent")
        .iter()
        .collect();
    let containers = if tabs.is_empty() {
        document
            .select(".SeasonsEpisodesMains ul#pm-grid")
            .iter()
            .collect::<Vec<_>>()
    } else {
        tabs
    };
    let mut episodes: Vec<Episode> = Vec::new();
    for (index, container) in containers.iter().enumerate() {
        let season = season_number(container, index);
        let title = season_title(document, container, season);
        for item in container.select("li").iter() {
            let Some((url, name)) = card_link(&item) else {
                continue;
            };
            if !matches!(page(url.as_str()), Some((Page::Watch(_), _))) {
                continue;
            }
            let number = episode_number(&name).unwrap_or_else(|| {
                episodes
                    .iter()
                    .filter(|episode| episode.season_number == Some(season))
                    .count() as u32
                    + 1
            });
            if episodes
                .iter()
                .any(|episode| episode.season_number == Some(season) && episode.number == number)
            {
                continue;
            }
            episodes.push(Episode {
                id: format!("{work_id}:s{season}e{number}"),
                number,
                name,
                url: url.to_string(),
                season_id: Some(format!("{work_id}:season:{season}")),
                season_number: Some(season),
                season_title: Some(title.clone()),
            });
        }
    }
    episodes.sort_by_key(|episode| (episode.season_number, episode.number));
    let seasons = seasons_from(work_id, &episodes);
    Ok((episodes, seasons))
}

fn seasons_from(work_id: &str, episodes: &[Episode]) -> Vec<Season> {
    let mut seasons: Vec<Season> = Vec::new();
    for episode in episodes {
        let number = episode.season_number.unwrap_or(1);
        match seasons.iter_mut().find(|season| season.number == number) {
            Some(season) => season.episodes.push(episode.clone()),
            None => seasons.push(Season {
                id: format!("{work_id}:season:{number}"),
                number,
                title: episode
                    .season_title
                    .clone()
                    .unwrap_or_else(|| format!("Season {number}")),
                episodes: vec![episode.clone()],
            }),
        }
    }
    seasons.sort_by_key(|season| season.number);
    seasons
}

fn parse_series(
    key: &SerieKey,
    html: &str,
) -> Result<(MediaWork, Vec<Episode>, Vec<Season>), String> {
    let document = Document::from(html);
    let title = first_text(&document, &[".pm-series-meta h1.title", "h1.title"])
        .ok_or_else(|| layout_changed("series", "a series title in h1.title"))?;
    let image = first_attr(&document, ".pm-poster-img img", "src")
        .and_then(|value| picture(&value))
        .or_else(|| first_attr(&document, "meta[property='og:image']", "content").and_then(|value| picture(&value)))
        .or_else(|| {
            // A series without a poster borrows its first episode's picture.
            document
                .select(".SeasonsEpisodesMains li")
                .iter()
                .map(|item| card_image(&item))
                .find(|image| !image.is_empty())
        })
        .unwrap_or_default();
    let description = first_text(
        &document,
        &[
            ".pm-series-description .description",
            ".pm-series-description",
        ],
    )
    .unwrap_or_default();
    let work = MediaWork {
        id: key.work_id(),
        provider: WYN_PROVIDER_ID.to_owned(),
        kind: MediaKind::Series,
        title,
        url: key.url(),
        image,
        description,
        genres: Vec::new(),
    };
    let (episodes, seasons) = series_episodes(&document, &work.id)?;
    Ok((work, episodes, seasons))
}

/// The servers of a `see.php` page as (label, URL). An episode with a single
/// server has no tabs, only the player itself.
fn server_links(document: &Document) -> Vec<(String, String)> {
    let mut links: Vec<(String, String)> = Vec::new();
    for item in document.select("li[data-embed-url]").iter() {
        let Some(value) = item.attr("data-embed-url") else {
            continue;
        };
        let label = ["a strong", "a"]
            .iter()
            .find_map(|selector| {
                item.select(selector)
                    .iter()
                    .map(|node| clean_text(&node.text().to_string()))
                    .find(|label| !label.is_empty())
            })
            .unwrap_or_default();
        links.push((label, value.trim().to_owned()));
    }
    if links.is_empty() {
        if let Some(value) = first_attr(document, "#Playerholder iframe[src], .embedded-video iframe[src]", "src") {
            links.push((String::new(), value));
        }
    }
    links
}

fn embed_url(value: &str) -> Option<reqwest::Url> {
    let value = if value.starts_with("//") { format!("https:{value}") } else { value.to_owned() };
    reqwest::Url::parse(&value)
        .ok()
        .map(crate::scrape::parsing::urls::without_www)
}

/// "vidspeed.org" -> "Vidspeed".
fn host_label(host: &str) -> String {
    let name = host.split('.').next().unwrap_or(host);
    let mut letters = name.chars();
    letters
        .next()
        .map(|first| first.to_uppercase().chain(letters).collect())
        .unwrap_or_else(|| "Server".to_owned())
}

fn sources_from_servers(document: &Document) -> Result<Vec<Source>, String> {
    let mut sources = Vec::new();
    let mut skipped = Vec::new();
    for (label, value) in server_links(document) {
        let Some(url) = embed_url(&value) else {
            skipped.push(label);
            continue;
        };
        let host = url.host_str().unwrap_or_default().to_owned();
        let label = if label.is_empty() { host_label(&host) } else { label };
        let value = url.to_string();
        let Some(provider) = crate::scrape::parsing::urls::embedded_player_provider(&value) else {
            skipped.push(label);
            continue;
        };
        sources.push(Source {
            label: label.clone(),
            res: None,
            premium: false,
            src: value.clone(),
            provider_id: WYN_PROVIDER_ID.to_owned(),
            server_id: host,
            server_name: label,
            target: PlaybackTarget::Embed {
                url: value,
                provider: provider.to_owned(),
            },
            mime: None,
            headers: BTreeMap::new(),
            referer: Some(format!("{BASE}/")),
            subtitles: Vec::new(),
            audio_tracks: Vec::new(),
            transcript: None,
            proxied: false,
        });
    }
    if sources.is_empty() {
        if skipped.is_empty() {
            return Err(layout_changed("playback", "a see.php server tab"));
        }
        return Err(format!(
            "Ahwak TV playback exposed no allowlisted HTTPS embed servers; skipped: {}.",
            skipped.join(", ")
        ));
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

fn site_page(file: &str, params: &[(&str, String)]) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(&format!("{BASE}/{file}"))
        .map_err(|error| format!("Unsupported Ahwak TV request URL: {error}"))?;
    if !params.is_empty() {
        url.query_pairs_mut()
            .extend_pairs(params.iter().map(|(key, value)| (*key, value.as_str())));
    }
    Ok(url)
}

/// What the episodes of one series share in a listing: the title before the
/// episode marker, without its season, dubbed and subtitled apart.
fn series_group(name: &str) -> Option<String> {
    let (before, _) = name.split_once("الحلقة")?;
    let base = clean_text(before.split("الموسم").next().unwrap_or(before));
    if base.is_empty() {
        return None;
    }
    Some(if name.contains("مدبلج") { format!("{base} مدبلج") } else { base })
}

/// The series an episode's watch page names, as a card.
fn series_card(watch_html: &str, episode: &Card) -> Option<Card> {
    let document = Document::from(watch_html);
    let (_, url) = series_of(&document)?;
    let name = first_text(&document, &[".pm-series-meta h1.title"])?;
    let image = first_attr(&document, ".pm-poster-img img", "src")
        .and_then(|value| picture(&value))
        .unwrap_or_else(|| episode.image.clone());
    Some(Card { name, url: url.to_string(), image, episode: None })
}

/// Puts each series where its first episode was. Episodes whose series is not
/// known stay, so nothing the site found gets lost.
fn group_episodes(cards: Vec<Card>, series: &HashMap<String, Card>) -> Vec<Card> {
    dedupe(
        cards
            .into_iter()
            .map(|card| match series_group(&card.name).and_then(|group| series.get(&group)) {
                Some(found) => found.clone(),
                None => card,
            })
            .collect(),
    )
}

/// Series looked up by earlier searches; typing a title asks again and again.
fn known_series() -> &'static Mutex<HashMap<String, Card>> {
    static KNOWN: OnceLock<Mutex<HashMap<String, Card>>> = OnceLock::new();
    KNOWN.get_or_init(Default::default)
}

const MAX_KNOWN_SERIES: usize = 512;
const MAX_SERIES_LOOKUPS: usize = 12;
const SERIES_LOOKUP_TIMEOUT: Duration = Duration::from_secs(5);

/// The site's search lists single episodes, fifty a page, so one series fills
/// the results. Each group's first episode says which series it belongs to.
async fn series_of_episodes(cards: &[Card]) -> HashMap<String, Card> {
    let mut found = HashMap::new();
    let mut wanted: Vec<(String, Card)> = Vec::new();
    for card in cards {
        let Some(group) = series_group(&card.name) else { continue };
        if found.contains_key(&group) || wanted.iter().any(|(name, _)| *name == group) {
            continue;
        }
        match known_series().lock().ok().and_then(|known| known.get(&group).cloned()) {
            Some(series) => {
                found.insert(group, series);
            }
            None if wanted.len() < MAX_SERIES_LOOKUPS => wanted.push((group, card.clone())),
            None => {}
        }
    }
    let lookups = wanted
        .into_iter()
        .map(|(group, card)| async move {
            let (_, url) = page(&card.url)?;
            let html = tokio::time::timeout(SERIES_LOOKUP_TIMEOUT, SITE.get(&url)).await.ok()?.ok()?;
            series_card(&html, &card).map(|series| (group, series))
        })
        .collect();
    let looked_up = crate::providers::arabseed::parallel(lookups).await;
    for (group, series) in looked_up.into_iter().flatten().flatten() {
        if let Ok(mut known) = known_series().lock() {
            if known.len() >= MAX_KNOWN_SERIES {
                known.clear();
            }
            known.insert(group.clone(), series.clone());
        }
        found.insert(group, series);
    }
    found
}

async fn fetch_search(query: &str) -> Result<Vec<Card>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("Ahwak TV search query is too long".to_owned());
    }
    let first = site_page("search.php", &[("keywords", query.to_owned())])?;
    let second = site_page("search.php", &[("keywords", query.to_owned()), ("page", "2".to_owned())])?;
    let (first, second) = tokio::join!(SITE.get(&first), SITE.get(&second));
    let mut cards = listing_cards(&first?, "search")?;
    // The second page is a bonus: a title with many episodes fills the first.
    cards.extend(second.ok().and_then(|html| listing_cards(&html, "search").ok()).unwrap_or_default());
    let cards = dedupe(cards);
    let series = series_of_episodes(&cards).await;
    Ok(group_episodes(cards, &series))
}

async fn fetch_browse(
    page: u32,
    genre: Option<String>,
    catalog_type: Option<String>,
    sort_value: Option<String>,
) -> Result<crate::scrape::BrowseResult, String> {
    let page = page.max(1);
    let mut sort_options = Vec::new();
    let mut selected_sort = None;
    let mut params = Vec::new();
    let file = if let Some(genre) = genre {
        if !genre
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
        {
            return Err("Unsupported Ahwak TV genre filter".to_owned());
        }
        params.push(("cat", genre));
        if let Some(requested) = sort_value {
            let Some((sort, _)) = SORTS
                .iter()
                .find(|(value, _)| *value == requested.as_str())
            else {
                return Err("Unsupported Ahwak TV sort".to_owned());
            };
            params.push(("sortby", (*sort).to_owned()));
            selected_sort = Some((*sort).to_owned());
        }
        sort_options = SORTS
            .iter()
            .map(|(value, label)| crate::scrape::BrowseSortOption {
                value: (*value).to_owned(),
                label: (*label).to_owned(),
            })
            .collect();
        "category.php"
    } else {
        match catalog_type.as_deref() {
            Some("top") => "topvideos.php",
            Some("series") => "moslslat.php",
            _ => "newvideos.php",
        }
    };
    if page > 1 {
        params.push(("page", page.to_string()));
    }
    let url = site_page(file, &params)?;
    let html = SITE.get(&url).await?;
    let items = listing_cards(&html, "browse")?;
    Ok(crate::scrape::BrowseResult {
        items,
        sort_options,
        selected_sort,
        ascending: None,
    })
}

async fn fetch_filters() -> Result<crate::scrape::BrowseFilterOptions, String> {
    let url = site_url(BASE).ok_or_else(|| "Unsupported Ahwak TV request URL".to_owned())?;
    let html = SITE.get(&url).await?;
    let document = Document::from(html.as_str());
    let mut genres = Vec::new();
    for anchor in document.select("#myNavmenu a[href]").iter() {
        let Some(href) = anchor.attr("href") else {
            continue;
        };
        let Some(url) = site_url(&href) else {
            continue;
        };
        if url.path() != "/category.php" {
            continue;
        }
        let Some(value) = url
            .query_pairs()
            .find(|(key, _)| key == "cat")
            .map(|(_, value)| value.into_owned())
        else {
            continue;
        };
        let label = clean_text(&anchor.text().to_string());
        if value.is_empty() || label.is_empty() {
            continue;
        }
        if !genres
            .iter()
            .any(|genre: &crate::scrape::BrowseFilterOption| genre.value == value)
        {
            genres.push(crate::scrape::BrowseFilterOption { value, label });
        }
    }
    if genres.is_empty() {
        return Err(layout_changed(
            "browse filters",
            "category links in #myNavmenu",
        ));
    }
    Ok(crate::scrape::BrowseFilterOptions {
        genres,
        types: TYPES
            .iter()
            .map(|(value, label)| crate::scrape::BrowseFilterOption {
                value: (*value).to_owned(),
                label: (*label).to_owned(),
            })
            .collect(),
    })
}

async fn fetch_home() -> Result<Home, String> {
    let home_url = site_url(BASE).ok_or_else(|| "Unsupported Ahwak TV request URL".to_owned())?;
    let series_url = site_page("moslslat.php", &[])?;
    let (home_html, series_html) = tokio::try_join!(SITE.get(&home_url), SITE.get(&series_url))?;
    let (featured, latest) = {
        let document = Document::from(home_html.as_str());
        let featured = document
            .select("ul#pm-carousel_featuredlist")
            .iter()
            .next()
            .map(|carousel| cards_in(&carousel))
            .unwrap_or_default();
        let latest = document
            .select("ul.pm-ul-browse-videos, ul#pm-grid")
            .iter()
            .next()
            .map(|container| cards_in(&container))
            .unwrap_or_default();
        (featured, latest)
    };
    let series = listing_cards(&series_html, "series")?;
    let featured = dedupe(featured);
    let latest = dedupe(latest);
    let mut episode_cards = featured.clone();
    episode_cards.extend(latest.iter().cloned());
    let series_by_episode = series_of_episodes(&episode_cards).await;
    let featured = group_episodes(featured, &series_by_episode);
    let latest = group_episodes(latest, &series_by_episode);
    let rails: Vec<Rail> = [
        ("Featured", featured),
        ("Latest episodes", latest),
        ("Series", series),
    ]
    .into_iter()
    .filter(|(_, items)| !items.is_empty())
    .map(|(title, items)| Rail {
        title: title.to_owned(),
        items,
    })
    .collect();
    if rails.is_empty() {
        return Err(layout_changed("home", "a featured or latest rail"));
    }
    Ok(Home {
        rails,
        warnings: Vec::new(),
    })
}

async fn fetch_anime(url: &str) -> Result<Anime, String> {
    let (page, canonical) = page(url).ok_or_else(|| "Unsupported Ahwak TV work URL".to_owned())?;
    let html = SITE.get(&canonical).await?;
    match page {
        Page::Serie(key) => series_anime(&key, &html),
        Page::Watch(vid) => {
            let series = {
                let document = Document::from(html.as_str());
                series_of(&document)
            };
            if let Some((key, url)) = series {
                let series_html = SITE.get(&url).await?;
                return series_anime(&key, &series_html);
            }
            let work = parse_video(&vid, &html)?;
            let playback_item = PlaybackItem {
                id: format!("{}:movie", work.id),
                work_id: work.id.clone(),
                number: 1,
                title: work.title.clone(),
                url: work.url.clone(),
            };
            Ok(Anime {
                name: work.title.clone(),
                work,
                episodes: Vec::new(),
                seasons: Vec::new(),
                playback_item: Some(playback_item),
                related: Vec::new(),
            })
        }
    }
}

fn series_anime(key: &SerieKey, html: &str) -> Result<Anime, String> {
    let (work, episodes, seasons) = parse_series(key, html)?;
    Ok(Anime {
        name: work.title.clone(),
        work,
        episodes,
        seasons,
        playback_item: None,
        related: Vec::new(),
    })
}

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    let Some((Page::Watch(vid), watch)) = page(url) else {
        return Err("Unsupported Ahwak TV playback URL".to_owned());
    };
    let html = SITE.get(&watch).await?;
    let poster = {
        let document = Document::from(html.as_str());
        first_attr(&document, "link[itemprop='thumbnailUrl']", "href")
            .or_else(|| first_attr(&document, "meta[property='og:image']", "content"))
            .or_else(|| first_attr(&document, ".pm-series-brief .pm-poster-img img", "src"))
            .and_then(|value| absolute_site_url(&value))
            .unwrap_or_default()
    };
    let see = see_url(&vid).ok_or_else(|| "Unsupported Ahwak TV playback URL".to_owned())?;
    let see_html = SITE.get_with_referer(&see, &watch).await?;
    let sources = {
        let see_document = Document::from(see_html.as_str());
        sources_from_servers(&see_document)?
    };
    let sources = crate::providers::embeds::prefer_own_player(sources, watch.as_str()).await;
    if sources.is_empty() {
        return Err("Ahwak TV no longer has a working video for this title. Try another provider.".to_owned());
    }
    Ok(EpisodeData {
        sources,
        poster,
        thumbs: String::new(),
        thumbnail_page: String::new(),
        transcript: None,
    })
}

async fn fetch_work(url: &str) -> Result<MediaWork, String> {
    let (page, canonical) = page(url).ok_or_else(|| "Unsupported Ahwak TV work URL".to_owned())?;
    let html = SITE.get(&canonical).await?;
    match page {
        Page::Serie(key) => parse_series(&key, &html).map(|(work, _, _)| work),
        Page::Watch(vid) => parse_video(&vid, &html),
    }
}

async fn build_playback_items(work: &MediaWork) -> Result<Vec<PlaybackItem>, String> {
    if work.kind != MediaKind::Series {
        return Ok(vec![PlaybackItem {
            id: format!("{}:movie", work.id),
            work_id: work.id.clone(),
            number: 1,
            title: work.title.clone(),
            url: work.url.clone(),
        }]);
    }
    let Some((Page::Serie(key), url)) = page(&work.url) else {
        return Err("Unsupported Ahwak TV work URL".to_owned());
    };
    let html = SITE.get(&url).await?;
    let (_, episodes, _) = parse_series(&key, &html)?;
    if episodes.is_empty() {
        return Err("Ahwak TV series has no episodes yet".to_owned());
    }
    Ok(episodes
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

pub struct WynAdapter;

impl ProviderAdapter for WynAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: WYN_PROVIDER_ID.to_owned(),
            name: "Ahwak TV".to_owned(),
            capabilities: Capabilities::wyn(),
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { fetch_filters().await.map(|_| ()) })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(fetch_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, crate::scrape::BrowseFilterOptions> {
        Box::pin(fetch_filters())
    }

    fn browse(
        &self,
        page: u32,
        genre: Option<String>,
        catalog_type: Option<String>,
        sort_value: Option<String>,
        _ascending: Option<bool>,
    ) -> AdapterFuture<'_, crate::scrape::BrowseResult> {
        Box::pin(fetch_browse(page, genre, catalog_type, sort_value))
    }

    fn search(&self, query: String) -> AdapterFuture<'_, Vec<Card>> {
        Box::pin(async move { fetch_search(&query).await })
    }

    fn anime(&self, url: String) -> AdapterFuture<'_, Anime> {
        Box::pin(async move { fetch_anime(&url).await })
    }

    fn episode(&self, _app: AppHandle, url: String) -> AdapterFuture<'_, EpisodeData> {
        Box::pin(async move { fetch_episode(&url).await })
    }

    fn image(&self, url: String) -> AdapterFuture<'_, super::ImageData> {
        Box::pin(async move {
            let parsed = reqwest::Url::parse(&url)
                .map_err(|_| "Unsupported Ahwak TV image URL".to_owned())?;
            if !parsed.path().starts_with("/uploads/") {
                return Err("Unsupported Ahwak TV image URL".to_owned());
            }
            SITE.image(&url).await
        })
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

    const LISTING: &str = include_str!("../../tests/fixtures/wyn/listing.html");
    const HOME: &str = include_str!("../../tests/fixtures/wyn/home.html");
    const SERIES: &str = include_str!("../../tests/fixtures/wyn/series.html");
    const WATCH: &str = include_str!("../../tests/fixtures/wyn/watch.html");
    const MOVIE: &str = include_str!("../../tests/fixtures/wyn/watch-movie.html");
    const SEE: &str = include_str!("../../tests/fixtures/wyn/see.html");

    #[test]
    fn recognizes_only_its_own_work_urls() {
        assert_eq!(
            page("https://wyn.ahwaktv.net/view-serie.php?name=khamsin-khamsin-series")
                .map(|(page, url)| (page, url.to_string())),
            Some((
                Page::Serie(SerieKey::Name("khamsin-khamsin-series".to_owned())),
                "https://wyn.ahwaktv.net/view-serie.php?name=khamsin-khamsin-series".to_owned(),
            ))
        );
        assert!(page("https://wyn.ahwaktv.net/view-serie.php?id=4889").is_some());
        assert!(page("https://wyn.ahwaktv.net/watch.php?vid=3E1d157ef").is_some());
        for url in [
            "http://wyn.ahwaktv.net/watch.php?vid=3E1d157ef",
            "https://wyn.ahwaktv.net:8443/watch.php?vid=3E1d157ef",
            "https://user@wyn.ahwaktv.net/watch.php?vid=3E1d157ef",
            "https://wyn.ahwaktv.net.evil.test/watch.php?vid=3E1d157ef",
            "https://wyn.ahwaktv.net/watch.php?vid=3E1d157ef&page=2",
            "https://wyn.ahwaktv.net/watch.php?vid=bad id",
            "https://wyn.ahwaktv.net/view-serie.php?name=../../etc",
            "https://wyn.ahwaktv.net/topvideos.php",
        ] {
            assert!(page(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn work_ids_match_the_frontend_identity() {
        assert_eq!(
            SerieKey::Name("khamsin-khamsin-series".to_owned()).work_id(),
            "wyn:series:khamsin-khamsin-series"
        );
        assert_eq!(
            SerieKey::Id("4889".to_owned()).work_id(),
            "wyn:series:id-4889"
        );
    }

    #[test]
    fn listing_cards_skip_the_login_link_and_read_episode_numbers() {
        let cards = listing_cards(LISTING, "listing").expect("listing cards");
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].name, "مسلسل خمسين خمسين الحلقة 14 الرابعة عشر HD");
        assert_eq!(cards[0].episode, Some(14));
        assert_eq!(
            cards[0].image,
            "https://wyn.ahwaktv.net/uploads/thumbs/82456bfcf-1.jpg"
        );
        assert_eq!(cards[1].episode, None);
        assert_eq!(cards[2].name, "فيلم برشامة 2026 كامل HD");
        assert_eq!(cards[2].episode, None);
    }

    #[test]
    fn home_exposes_featured_and_latest_rails() {
        let document = Document::from(HOME);
        let featured = document
            .select("ul#pm-carousel_featuredlist")
            .iter()
            .next()
            .map(|carousel| cards_in(&carousel))
            .unwrap_or_default();
        assert_eq!(featured.len(), 1);
        assert_eq!(
            featured[0].url,
            "https://wyn.ahwaktv.net/watch.php?vid=dd4b0268d"
        );
        let latest = document
            .select("ul.pm-ul-browse-videos, ul#pm-grid")
            .iter()
            .next()
            .map(|container| cards_in(&container))
            .unwrap_or_default();
        assert_eq!(latest.len(), 1);
        assert_eq!(latest[0].episode, Some(8));
    }

    #[test]
    fn series_page_groups_episodes_into_seasons() {
        let key = SerieKey::Name("khamsin-khamsin-series".to_owned());
        let (work, episodes, seasons) = parse_series(&key, SERIES).expect("series page");
        assert_eq!(work.kind, MediaKind::Series);
        assert_eq!(work.title, "مسلسل خمسين خمسين");
        assert_eq!(
            work.image,
            "https://wyn.ahwaktv.net/uploads/thumbs/d12a64eb-1.jpg"
        );
        assert_eq!(episodes.len(), 3);
        assert_eq!(episodes[0].number, 1);
        assert_eq!(episodes[2].season_number, Some(2));
        assert_eq!(seasons.len(), 2);
        assert_eq!(seasons[1].title, "الموسم 2");
        assert_eq!(seasons[1].episodes.len(), 1);
    }

    #[test]
    fn watch_page_knows_its_series() {
        let document = Document::from(WATCH);
        assert!(series_of(&document).is_some());
        let episode = parse_video("3E1d157ef", WATCH).expect("video work");
        assert_eq!(episode.kind, MediaKind::Movie);
        assert_eq!(episode.id, "wyn:video:3E1d157ef");
        assert_eq!(
            episode.url,
            "https://wyn.ahwaktv.net/watch.php?vid=3E1d157ef"
        );
    }

    #[test]
    fn movie_pages_have_no_series() {
        let document = Document::from(MOVIE);
        assert!(series_of(&document).is_none());
        let movie = parse_video("57B347332", MOVIE).expect("movie work");
        assert_eq!(movie.title, "فيلم الكلاب السبعة (7 Dogs) 2026 كامل HD");
        assert_eq!(
            movie.image,
            "https://wyn.ahwaktv.net/uploads/thumbs/57B347332-1.jpg"
        );
    }

    #[test]
    fn arabic_series_names_are_accepted_and_encoded() {
        let (found, url) = page("https://wyn.ahwaktv.net/view-serie.php?name=%d8%b2%d9%87%d8%b1%d8%a9-%d9%85%d8%af%d8%a8%d9%84%d8%ac")
            .expect("an Arabic series URL");
        assert_eq!(found, Page::Serie(SerieKey::Name("زهرة-مدبلج".to_owned())));
        assert_eq!(url.as_str(), "https://wyn.ahwaktv.net/view-serie.php?name=%D8%B2%D9%87%D8%B1%D8%A9-%D9%85%D8%AF%D8%A8%D9%84%D8%AC");
        let Page::Serie(key) = found else { unreachable!() };
        assert_eq!(key.work_id(), "wyn:series:%D8%B2%D9%87%D8%B1%D8%A9-%D9%85%D8%AF%D8%A8%D9%84%D8%AC");
        assert!(page("https://wyn.ahwaktv.net/view-serie.php?name=a%20b").is_none());
        assert!(page("https://wyn.ahwaktv.net/view-serie.php?name=a%2Fb").is_none());
    }

    #[test]
    fn search_results_collapse_into_their_series() {
        let card = |name: &str, id: &str| Card {
            name: name.to_owned(),
            url: format!("{BASE}/watch.php?vid={id}"),
            image: String::new(),
            episode: episode_number(name),
        };
        assert_eq!(series_group("مسلسل العهد الموسم الثالث الحلقة 3 مترجمة").as_deref(), Some("مسلسل العهد"));
        assert_eq!(series_group("مسلسل العهد الحلقة 307 مدبلجة").as_deref(), Some("مسلسل العهد مدبلج"));
        assert_eq!(series_group("فيلم برشامة 2026 كامل HD"), None);

        let found = series_card(WATCH, &card("مسلسل خمسين خمسين الحلقة 1", "3E1d157ef")).expect("a series");
        assert_eq!(found.name, "مسلسل خمسين خمسين");
        assert_eq!(found.url, "https://wyn.ahwaktv.net/view-serie.php?name=khamsin-khamsin-series");
        assert_eq!(found.episode, None);

        let series = HashMap::from([("مسلسل خمسين خمسين".to_owned(), found)]);
        let names: Vec<String> = group_episodes(
            vec![
                card("مسلسل خمسين خمسين الحلقة 2", "aaaa2"),
                card("فيلم برشامة 2026 كامل HD", "bbbb1"),
                card("مسلسل خمسين خمسين الحلقة 1", "aaaa1"),
                card("مسلسل بلا صفحة الحلقة 4", "cccc4"),
                card("مسلسل بلا صفحة الحلقة 5", "cccc5"),
            ],
            &series,
        )
        .into_iter()
        .map(|card| card.name)
        .collect();
        assert_eq!(
            names,
            ["مسلسل خمسين خمسين", "فيلم برشامة 2026 كامل HD", "مسلسل بلا صفحة الحلقة 4", "مسلسل بلا صفحة الحلقة 5"]
        );
    }

    #[test]
    fn a_single_server_page_plays_its_iframe() {
        let document = Document::from(
            r#"<div id="Playerholder" class="embedded-video"><iframe src="https://www.vidspeed.org/embed-vvpro8xvof9e.html"></iframe></div>"#,
        );
        let sources = sources_from_servers(&document).expect("one server");
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].label, "Vidspeed");
        assert_eq!(sources[0].src, "https://vidspeed.org/embed-vvpro8xvof9e.html");
    }

    #[test]
    fn the_theme_placeholder_is_not_a_poster() {
        assert_eq!(picture("https://wyn.ahwaktv.net/templates/ahwak/img/no-thumbnail.jpg"), None);
        assert!(picture("https://wyn.ahwaktv.net/uploads/thumbs/a-1.jpg").is_some());
    }

    #[test]
    fn see_page_keeps_only_allowlisted_servers() {
        let document = Document::from(SEE);
        let sources = sources_from_servers(&document).expect("servers");
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].label, "Vidmoly");
        assert_eq!(sources[0].server_id, "vidmoly.org");
        assert_eq!(
            sources[0].target,
            PlaybackTarget::Embed {
                url: "https://vidmoly.org/embed-2jcdaclrpyqi.html".to_owned(),
                provider: "filehost".to_owned(),
            }
        );
    }

    #[tokio::test]
    #[ignore = "requires live wyn.ahwaktv.net; run manually or from the live smoke workflow"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        assert!(home.rails.iter().any(|rail| rail.title == "Latest episodes"));

        let filters = fetch_filters().await.expect("live filters parse");
        assert!(filters.genres.len() > 20, "{} genres", filters.genres.len());

        let series = fetch_browse(1, None, Some("series".to_owned()), None)
            .await
            .expect("live series browse parses");
        let card = series.items.first().expect("a live series card");
        assert!(card.url.contains("view-serie.php"));
        let detail = fetch_anime(&card.url).await.expect("live series parses");
        let episode = detail.episodes.first().expect("a live episode");
        let playback = fetch_episode(&episode.url)
            .await
            .expect("live episode sources");
        assert!(!playback.sources.is_empty());

        let movie = home
            .rails
            .iter()
            .flat_map(|rail| rail.items.iter())
            .find(|card| card.name.contains("فيلم") && card.url.contains("watch.php"))
            .expect("a live movie card");
        let work = fetch_anime(&movie.url).await.expect("live movie parses");
        let item = work.playback_item.expect("a movie playback item");
        assert!(fetch_episode(&item.url).await.is_ok());

        let search = fetch_search("ناروتو").await.expect("live search parses");
        assert!(!search.is_empty());
        // A series named in Arabic, found through its episodes.
        let search = fetch_search("زهرة الثالوث").await.expect("live search parses");
        let card = search.iter().find(|card| card.url.contains("view-serie.php")).expect("a series card");
        assert!(fetch_anime(&card.url).await.expect("live Arabic series parses").episodes.len() > 20);
    }
}
