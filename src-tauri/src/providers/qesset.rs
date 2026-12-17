//! Qissat Eshq (qesset.net) provider adapter: Turkish series and films in
//! their own sound, with Arabic subtitles in the picture.
//!
//! The site is a server-rendered WordPress theme ("vo_2025"). The site map, as
//! of December 2026:
//!
//! - listings: `/recently-added/` (latest episodes), `/find/` (every series),
//!   `/category/yeni-filmler/` (films) and `/category/alarshif/` (finished
//!   series), each with `page/<n>/`. Search is `/?s=QUERY`. All of them render
//!   `article .block-post > a` cards.
//! - works: `/yeni-show/<slug>/` is a series with all its episodes,
//!   `/clarus/<slug>/` an episode, `/movies/<slug>/` a film.
//! - playback: an episode or film links its player page as
//!   `watch?post=<base64 JSON>`. The JSON names the servers and their video
//!   ids, so the player page itself is never opened.
//!
//! Some episodes also have a copy on Dailymotion whose owner allows it only on
//! Dailymotion's own site. The app does not play it; it links to its page.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_QESSET_PROVIDER=0` hides it.

use crate::providers::site::Site;
use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer, ProviderAdapter,
    ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::parsing::urls::plain_https;
use crate::scrape::{Anime, Card, Episode, EpisodeData, ExternalPage, Home, Rail, Season};
use base64::Engine;
use dom_query::{Document, Selection};
use std::collections::{BTreeMap, HashSet};
use tauri::AppHandle;

pub const QESSET_PROVIDER_ID: &str = "qesset";
const HOST: &str = "qesset.net";
const BASE: &str = "https://qesset.net";
/// The site's earlier address, which its own pages still name in places.
/// Mirrored by `aliasHosts` in src/lib/provider-definitions.ts.
const ALIAS_HOSTS: &[&str] = &["qeseh.net"];
/// The page that holds the servers' iframes, which they expect as Referer.
const PLAYER_REFERER: &str = "https://qesen.net/";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_QESSET_PROVIDER";

pub(crate) const SITE: Site = Site {
    id: QESSET_PROVIDER_ID,
    name: "Qissat Eshq",
    hosts: &[HOST],
    image_hosts: &[HOST],
    max_page_bytes: 4 * 1024 * 1024,
};

/// The browse types: value, label and the listing's path.
const TYPES: [(&str, &str, &str); 4] = [
    ("latest", "Latest episodes", "recently-added"),
    ("series", "Series", "find"),
    ("complete", "Finished series", "category/alarshif"),
    ("movies", "Movies", "category/yeni-filmler"),
];

fn clean_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PageKind {
    Series,
    Episode,
    Movie,
}

impl PageKind {
    const ALL: [Self; 3] = [Self::Series, Self::Episode, Self::Movie];

    const fn path(self) -> &'static str {
        match self {
            Self::Series => "yeni-show",
            Self::Episode => "clarus",
            Self::Movie => "movies",
        }
    }

    const fn id(self) -> &'static str {
        match self {
            Self::Series => "series",
            Self::Episode => "episode",
            Self::Movie => "movie",
        }
    }
}

/// One page of the site. `slug` keeps the URL's percent escapes, in lower case.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Page {
    kind: PageKind,
    slug: String,
}

impl Page {
    fn url(&self) -> String {
        format!("{BASE}/{}/{}/", self.kind.path(), self.slug)
    }

    fn work_id(&self) -> String {
        format!("{QESSET_PROVIDER_ID}:{}:{}", self.kind.id(), self.slug)
    }
}

/// A URL of the site, whichever of its addresses it was written with.
fn site_url(value: &str) -> Option<reqwest::Url> {
    let mut url = reqwest::Url::parse(BASE).ok()?.join(value.trim()).ok()?;
    if !plain_https(&url) {
        return None;
    }
    if ALIAS_HOSTS.contains(&url.host_str()?) {
        url.set_host(Some(HOST)).ok()?;
    }
    SITE.owns(&url).then_some(url)
}

/// The same slugs are accepted by `QESSET_SLUG` in
/// src/lib/provider-definitions.ts.
fn slug(value: &str) -> Option<String> {
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'%');
    ((1..=512).contains(&value.len()) && value.bytes().all(allowed)).then(|| value.to_ascii_lowercase())
}

fn page(value: &str) -> Option<Page> {
    let url = site_url(value)?;
    if url.query().is_some() {
        return None;
    }
    let (kind, rest) = url.path().trim_matches('/').split_once('/')?;
    let kind = PageKind::ALL.into_iter().find(|candidate| candidate.path() == kind)?;
    Some(Page { kind, slug: slug(rest)? })
}

/// A picture the site hosts.
fn picture(value: &str) -> Option<String> {
    site_url(value)
        .filter(|url| url.path().starts_with("/wp-content/uploads/"))
        .map(|url| url.to_string())
}

/// The theme shows its pictures as `background-image:url(...)`.
fn background(scope: &Selection<'_>, selector: &str) -> Option<String> {
    scope.select(selector).iter().find_map(|node| {
        let style = node.attr("style")?.to_string();
        let (_, rest) = style.split_once("url(")?;
        let (url, _) = rest.split_once(')')?;
        picture(url.trim().trim_matches(['"', '\'']))
    })
}

fn first_text(scope: &Selection<'_>, selector: &str) -> Option<String> {
    scope
        .select(selector)
        .iter()
        .map(|node| clean_text(&node.text()))
        .find(|text| !text.is_empty())
}

/// The last number in `value`: "زهرة الثالوث – الحلقة 12" is 12.
fn last_number(value: &str) -> Option<u32> {
    value
        .split(|character: char| !character.is_ascii_digit())
        .rfind(|digits| !digits.is_empty())?
        .parse()
        .ok()
        .filter(|number| *number > 0)
}

fn card(item: &Selection<'_>) -> Option<(Page, Card)> {
    let anchor = item.select("a[href]").iter().next()?;
    let page = page(&anchor.attr("href")?)?;
    let name = first_text(item, ".title")?;
    let episode = match page.kind {
        PageKind::Episode => first_text(item, ".episodeNum")
            .and_then(|text| last_number(&text))
            .or_else(|| last_number(&name)),
        _ => None,
    };
    let image = background(item, "[style*='url(']").unwrap_or_default();
    let card = Card { name, url: page.url(), image, episode };
    Some((page, card))
}

fn cards(document: &Document) -> Vec<(Page, Card)> {
    let mut seen = HashSet::new();
    document
        .select("article .block-post")
        .iter()
        .filter_map(|item| card(&item))
        .filter(|(_, card)| seen.insert(card.url.clone()))
        .collect()
}

/// The cards of a listing. Every page of the site has the search box, so a
/// page without it is not the site's, and one with it has no results.
fn listing(html: &str, flow: &str) -> Result<Vec<Card>, String> {
    let document = Document::from(html);
    let found = cards(&document);
    if found.is_empty() && !document.select("form input[name='s']").exists() {
        return Err(SITE.layout_changed(flow, "article cards"));
    }
    Ok(found.into_iter().map(|(_, card)| card).collect())
}

fn site_page(path: &str, page: u32) -> Result<reqwest::Url, String> {
    let address = if page > 1 { format!("{BASE}/{path}/page/{page}/") } else { format!("{BASE}/{path}/") };
    reqwest::Url::parse(&address).map_err(|error| format!("Unsupported Qissat Eshq request URL: {error}"))
}

fn parse_work(page: &Page, html: &str) -> Result<MediaWork, String> {
    let document = Document::from(html);
    let info = document.select(".singleSeries");
    let title = first_text(&info, ".info h1")
        .or_else(|| first_text(&document.select("body"), "h1"))
        .ok_or_else(|| SITE.layout_changed(page.kind.id(), "a title in h1"))?;
    let image = background(&info, ".cover .img")
        .or_else(|| {
            document
                .select("meta[property='og:image']")
                .iter()
                .find_map(|meta| picture(&meta.attr("content")?))
        })
        .unwrap_or_default();
    Ok(MediaWork {
        id: page.work_id(),
        provider: QESSET_PROVIDER_ID.to_owned(),
        kind: if page.kind == PageKind::Movie { MediaKind::Movie } else { MediaKind::Series },
        title,
        url: page.url(),
        image,
        description: first_text(&info, ".story").unwrap_or_default(),
        genres: Vec::new(),
    })
}

/// A series' episodes, first to last; the site lists the newest first. It
/// numbers them straight through the seasons, so they form one.
fn parse_series(page: &Page, html: &str) -> Result<(MediaWork, Vec<Episode>), String> {
    let work = parse_work(page, html)?;
    let season = format!("{}:season:1", work.id);
    let mut seen = HashSet::new();
    let mut episodes: Vec<Episode> = cards(&Document::from(html))
        .into_iter()
        .filter(|(page, _)| page.kind == PageKind::Episode)
        .filter_map(|(_, card)| {
            let number = card.episode.filter(|number| seen.insert(*number))?;
            Some(Episode {
                id: format!("{}:s1e{number}", work.id),
                number,
                name: card.name,
                url: card.url,
                season_id: Some(season.clone()),
                season_number: Some(1),
                season_title: Some("Season 1".to_owned()),
            })
        })
        .collect();
    episodes.sort_by_key(|episode| episode.number);
    Ok((work, episodes))
}

/// The series an episode's page belongs to.
fn series_of(html: &str) -> Option<Page> {
    let document = Document::from(html);
    let found = document
        .select(".singleSeries h1 a[href]")
        .iter()
        .find_map(|anchor| page(&anchor.attr("href")?).filter(|page| page.kind == PageKind::Series));
    found
}

#[derive(serde::Deserialize)]
struct Servers {
    servers: Vec<Server>,
}

#[derive(Debug, PartialEq, Eq, serde::Deserialize)]
struct Server {
    #[serde(default)]
    name: String,
    #[serde(default)]
    id: String,
}

/// The servers in the `post` value of a page's player link.
fn servers(html: &str) -> Result<Vec<Server>, String> {
    let document = Document::from(html);
    let post = document
        .select("a[href*='post=']")
        .iter()
        .find_map(|anchor| {
            let url = reqwest::Url::parse(&anchor.attr("href")?).ok()?;
            let post = url.query_pairs().find(|(key, _)| key == "post").map(|(_, value)| value.into_owned());
            post
        })
        .ok_or_else(|| "Qissat Eshq has no video for this title yet.".to_owned())?;
    // A "+" left unescaped in the link reads as a space.
    let post = post.replace(' ', "+");
    base64::engine::general_purpose::STANDARD_NO_PAD
        .decode(post.trim_end_matches('='))
        .ok()
        .and_then(|json| serde_json::from_slice::<Servers>(&json).ok())
        .map(|found| found.servers)
        .ok_or_else(|| SITE.layout_changed("playback", "a server list in the player link"))
}

fn video_id(value: &str) -> bool {
    (4..=40).contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

/// The iframe the site's own script makes for a server.
fn embed_url(server: &Server) -> Option<String> {
    let id = server.id.trim();
    if !video_id(id) {
        return None;
    }
    let url = match server.name.as_str() {
        "Arab HD" => format!("https://arabhd.onl/embed-{id}.html"),
        "estream" => format!("https://arabveturk.com/embed-{id}.html"),
        "now" => format!("https://extreamnow.org/embed-{id}.html"),
        "Red HD" => format!("https://iplayerhls.com/e/{id}"),
        "ok" => format!("https://ok.ru/videoembed/{id}"),
        _ => return None,
    };
    Some(url)
}

fn server_label(name: &str) -> &str {
    match name {
        "estream" => "Estream",
        "now" => "Extreamnow",
        "ok" => "Ok",
        name => name,
    }
}

fn source(server: &Server) -> Option<Source> {
    let url = embed_url(server)?;
    let provider = crate::scrape::parsing::urls::embedded_player_provider(&url)?;
    let label = server_label(&server.name).to_owned();
    Some(Source {
        label: label.clone(),
        res: None,
        premium: false,
        src: url.clone(),
        provider_id: QESSET_PROVIDER_ID.to_owned(),
        server_id: reqwest::Url::parse(&url).ok()?.host_str()?.to_owned(),
        server_name: label,
        target: PlaybackTarget::Embed { url, provider: provider.to_owned() },
        mime: None,
        headers: BTreeMap::new(),
        referer: Some(PLAYER_REFERER.to_owned()),
        subtitles: Vec::new(),
        audio_tracks: Vec::new(),
        transcript: None,
        proxied: false,
    })
}

fn sources_of(servers: &[Server]) -> Vec<Source> {
    let mut sources: Vec<Source> = servers.iter().filter_map(source).collect();
    // Arab HD has every title, in its best quality.
    sources.sort_by_key(|source| source.server_id != "arabhd.onl");
    sources
}

/// The title's copy on Dailymotion, for the browser.
fn dailymotion(servers: &[Server]) -> Option<ExternalPage> {
    servers
        .iter()
        .find(|server| server.name == "dailymotion" && video_id(&server.id))
        .map(|server| ExternalPage {
            name: "Dailymotion".to_owned(),
            url: format!("https://www.dailymotion.com/video/{}", server.id),
        })
}

async fn fetch(page: &Page) -> Result<String, String> {
    let url = reqwest::Url::parse(&page.url()).map_err(|_| "Unsupported Qissat Eshq URL".to_owned())?;
    SITE.get(&url).await
}

async fn fetch_listing(path: &str, page: u32) -> Result<Vec<Card>, String> {
    listing(&SITE.get(&site_page(path, page)?).await?, path)
}

async fn fetch_home() -> Result<Home, String> {
    let (latest, series, movies) = tokio::join!(
        fetch_listing("recently-added", 1),
        fetch_listing("find", 1),
        fetch_listing("category/yeni-filmler", 1),
    );
    let rails: Vec<Rail> = [("Latest episodes", latest?), ("Series", series?), ("Movies", movies.unwrap_or_default())]
        .into_iter()
        .filter(|(_, items)| !items.is_empty())
        .map(|(title, items)| Rail { title: title.to_owned(), items })
        .collect();
    if rails.is_empty() {
        return Err(SITE.layout_changed("home", "article cards"));
    }
    Ok(Home { rails, warnings: Vec::new() })
}

async fn fetch_browse(page: u32, catalog_type: Option<String>) -> Result<crate::scrape::BrowseResult, String> {
    let wanted = catalog_type.as_deref().unwrap_or("latest");
    let (_, _, path) = TYPES
        .iter()
        .find(|(value, ..)| *value == wanted)
        .ok_or_else(|| "Unsupported Qissat Eshq catalog type".to_owned())?;
    let items = match fetch_listing(path, page.max(1)).await {
        // The page after the last one.
        Err(error) if page > 1 && error.contains("HTTP 404") => Vec::new(),
        found => found?,
    };
    Ok(crate::scrape::BrowseResult { items, sort_options: Vec::new(), selected_sort: None, ascending: None })
}

fn filters() -> crate::scrape::BrowseFilterOptions {
    crate::scrape::BrowseFilterOptions {
        genres: Vec::new(),
        types: TYPES
            .iter()
            .map(|(value, label, _)| crate::scrape::BrowseFilterOption {
                value: (*value).to_owned(),
                label: (*label).to_owned(),
            })
            .collect(),
    }
}

async fn fetch_search(query: &str) -> Result<Vec<Card>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("Qissat Eshq search query is too long".to_owned());
    }
    let url = reqwest::Url::parse_with_params(BASE, [("s", query)])
        .map_err(|error| format!("Unsupported Qissat Eshq request URL: {error}"))?;
    listing(&SITE.get(&url).await?, "search")
}

/// The title a URL leads to: an episode's page leads to its series.
async fn work_page(url: &str) -> Result<(Page, String), String> {
    let page = page(url).ok_or_else(|| "Unsupported Qissat Eshq work URL".to_owned())?;
    let html = fetch(&page).await?;
    if page.kind != PageKind::Episode {
        return Ok((page, html));
    }
    let series = series_of(&html).ok_or_else(|| SITE.layout_changed("episode", "a link to its series"))?;
    let html = fetch(&series).await?;
    Ok((series, html))
}

fn movie_item(work: &MediaWork) -> PlaybackItem {
    PlaybackItem {
        id: format!("{}:movie", work.id),
        work_id: work.id.clone(),
        number: 1,
        title: work.title.clone(),
        url: work.url.clone(),
    }
}

fn anime_of(page: &Page, html: &str) -> Result<Anime, String> {
    if page.kind == PageKind::Movie {
        let work = parse_work(page, html)?;
        return Ok(Anime {
            name: work.title.clone(),
            playback_item: Some(movie_item(&work)),
            work,
            episodes: Vec::new(),
            seasons: Vec::new(),
            related: Vec::new(),
        });
    }
    let (work, episodes) = parse_series(page, html)?;
    let seasons = if episodes.is_empty() {
        Vec::new()
    } else {
        vec![Season {
            id: format!("{}:season:1", work.id),
            number: 1,
            title: "Season 1".to_owned(),
            episodes: episodes.clone(),
        }]
    };
    Ok(Anime { name: work.title.clone(), work, episodes, seasons, playback_item: None, related: Vec::new() })
}

async fn fetch_anime(url: &str) -> Result<Anime, String> {
    let (page, html) = work_page(url).await?;
    anime_of(&page, &html)
}

async fn fetch_episode(url: &str) -> Result<EpisodeData, String> {
    let page = page(url)
        .filter(|page| page.kind != PageKind::Series)
        .ok_or_else(|| "Unsupported Qissat Eshq playback URL".to_owned())?;
    let html = fetch(&page).await?;
    let servers = servers(&html)?;
    let poster = parse_work(&page, &html).map(|work| work.image).unwrap_or_default();
    let sources = crate::providers::embeds::prefer_own_player(sources_of(&servers), PLAYER_REFERER).await;
    if sources.is_empty() {
        return Err("Qissat Eshq has no working video for this title. Try another provider.".to_owned());
    }
    Ok(EpisodeData {
        sources,
        poster,
        thumbs: String::new(),
        thumbnail_page: String::new(),
        transcript: None,
        external: dailymotion(&servers),
    })
}

fn offer(source: Source) -> PlaybackOffer {
    PlaybackOffer {
        label: source.label,
        resolution: None,
        embed: matches!(source.target, PlaybackTarget::Embed { .. }),
        url: source.src,
        mime: source.mime,
        headers: source.headers,
        referer: source.referer,
        server: Some(source.server_id),
        subtitles: source.subtitles,
        audio_tracks: source.audio_tracks,
        transcript: source.transcript,
    }
}

pub struct QessetAdapter;

impl ProviderAdapter for QessetAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: QESSET_PROVIDER_ID.to_owned(),
            name: "Qissat Eshq".to_owned(),
            capabilities: Capabilities {
                movies: true,
                series: true,
                servers: true,
                embeds: true,
                ..Capabilities::none()
            },
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async { fetch_listing("recently-added", 1).await.map(|_| ()) })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(fetch_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, crate::scrape::BrowseFilterOptions> {
        Box::pin(async { Ok(filters()) })
    }

    fn browse(
        &self,
        page: u32,
        _genre: Option<String>,
        catalog_type: Option<String>,
        _sort_value: Option<String>,
        _ascending: Option<bool>,
    ) -> AdapterFuture<'_, crate::scrape::BrowseResult> {
        Box::pin(fetch_browse(page, catalog_type))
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
            let url = picture(&url).ok_or_else(|| "Unsupported Qissat Eshq image URL".to_owned())?;
            SITE.image(&url).await
        })
    }

    fn owns_image_host(&self, host: &str) -> bool {
        SITE.owns_image_host(host)
    }

    fn work(&self, url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async move {
            let (page, html) = work_page(&url).await?;
            parse_work(&page, &html).map(Some)
        })
    }

    fn playback_items(&self, work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async move {
            if work.kind != MediaKind::Series {
                return Ok(Some(vec![movie_item(&work)]));
            }
            let (page, html) = work_page(&work.url).await?;
            let (_, episodes) = parse_series(&page, &html)?;
            let items = episodes
                .into_iter()
                .map(|episode| PlaybackItem {
                    id: episode.id,
                    work_id: work.id.clone(),
                    number: episode.number,
                    title: episode.name,
                    url: episode.url,
                })
                .collect();
            Ok(Some(items))
        })
    }

    fn playback_offers(&self, _app: AppHandle, item: PlaybackItem) -> AdapterFuture<'_, Option<Vec<PlaybackOffer>>> {
        Box::pin(async move {
            let playback = fetch_episode(&item.url).await?;
            Ok(Some(playback.sources.into_iter().map(offer).collect()))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTING: &str = include_str!("../../tests/fixtures/qesset/listing.html");
    const SERIES: &str = include_str!("../../tests/fixtures/qesset/series.html");
    const EPISODE: &str = include_str!("../../tests/fixtures/qesset/episode.html");
    const MOVIE: &str = include_str!("../../tests/fixtures/qesset/movie.html");

    fn server(name: &str, id: &str) -> Server {
        Server { name: name.to_owned(), id: id.to_owned() }
    }

    #[test]
    fn recognizes_only_its_own_pages() {
        let found = page("https://qesset.net/yeni-show/zahret-althalouth-kqvmt/").expect("a series");
        assert_eq!(found.kind, PageKind::Series);
        assert_eq!(found.work_id(), "qesset:series:zahret-althalouth-kqvmt");
        assert_eq!(page("https://qesset.net/clarus/hercai-episode-1/").unwrap().kind, PageKind::Episode);
        assert_eq!(page("https://qesset.net/movies/mustang").unwrap().url(), "https://qesset.net/movies/mustang/");
        for url in [
            "http://qesset.net/movies/mustang/",
            "https://qesset.net:8443/movies/mustang/",
            "https://user@qesset.net/movies/mustang/",
            "https://qesset.net.evil.test/movies/mustang/",
            "https://qesset.net/movies/mustang/extra/",
            "https://qesset.net/movies/mustang/?p=2",
            "https://qesset.net/movies/",
            "https://qesset.net/oyuncu/someone/",
        ] {
            assert!(page(url).is_none(), "unexpectedly accepted {url}");
        }
    }

    #[test]
    fn the_earlier_address_names_the_same_pages_and_pictures() {
        assert_eq!(
            page("https://qeseh.net/movies/mustang/").unwrap().url(),
            "https://qesset.net/movies/mustang/"
        );
        assert_eq!(
            picture("https://qeseh.net/wp-content/uploads/2020/05/HesanBry.jpg").as_deref(),
            Some("https://qesset.net/wp-content/uploads/2020/05/HesanBry.jpg")
        );
        assert_eq!(picture("https://qesset.net/wp-content/themes/vo_2025/logo.png"), None);
        assert_eq!(picture("https://example.com/wp-content/uploads/a.jpg"), None);
    }

    #[test]
    fn listings_hold_episodes_series_and_films() {
        let cards = listing(LISTING, "listing").expect("cards");
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].name, "مسلسل حبك نار الحلقة 15");
        assert_eq!(cards[0].episode, Some(15));
        assert_eq!(cards[0].image, "https://qesset.net/wp-content/uploads/2026/08/Nar-long.jpg");
        assert_eq!(cards[1].name, "مسلسل صيف جاف");
        assert_eq!(cards[1].episode, None);
        assert_eq!(cards[2].url, "https://qesset.net/movies/mustang/");
    }

    #[test]
    fn a_search_without_results_is_empty_and_a_strange_page_is_an_error() {
        let empty = r#"<form action="https://qesset.net"><input name="s"></form><div class="sec-line"></div>"#;
        assert!(listing(empty, "search").expect("no results").is_empty());
        assert!(listing("<p>Parked domain</p>", "search").is_err());
    }

    #[test]
    fn a_series_lists_its_episodes_in_order() {
        let series = page("https://qesset.net/yeni-show/zahret-althalouth-kqvmt/").unwrap();
        let anime = anime_of(&series, SERIES).expect("a series");
        assert_eq!(anime.name, "مسلسل زهرة الثالوث");
        assert_eq!(anime.work.kind, MediaKind::Series);
        assert_eq!(anime.work.description, "قصة المسلسل");
        // The address in the page has Arabic letters as they are.
        assert!(anime.work.image.starts_with("https://qesset.net/wp-content/uploads/2020/05/%D8%B2"));
        let numbers: Vec<u32> = anime.episodes.iter().map(|episode| episode.number).collect();
        assert_eq!(numbers, [1, 2, 69]);
        assert_eq!(anime.episodes[0].id, "qesset:series:zahret-althalouth-kqvmt:s1e1");
        assert_eq!(anime.episodes[0].url, "https://qesset.net/clarus/hercai-episode-1/");
        assert_eq!(anime.seasons.len(), 1);
        assert_eq!(anime.seasons[0].episodes.len(), 3);
    }

    #[test]
    fn an_episode_names_its_series_and_servers() {
        assert_eq!(series_of(EPISODE), page("https://qesset.net/yeni-show/zahret-althalouth-kqvmt/"));
        let servers = servers(EPISODE).expect("servers");
        let sources = sources_of(&servers);
        let hosts: Vec<&str> = sources.iter().map(|source| source.server_id.as_str()).collect();
        assert_eq!(hosts, ["arabhd.onl", "arabveturk.com"]);
        assert_eq!(sources[0].src, "https://arabhd.onl/embed-udz30nshnq6g.html");
        assert_eq!(sources[0].referer.as_deref(), Some("https://qesen.net/"));
        // Dailymotion is a link for the browser, never a source.
        let external = dailymotion(&servers).expect("a Dailymotion page");
        assert_eq!(external.url, "https://www.dailymotion.com/video/k7kpWulzRmf6jBvkUhF");
    }

    #[test]
    fn a_film_plays_itself() {
        let film = page("https://qesset.net/movies/mustang/").unwrap();
        let anime = anime_of(&film, MOVIE).expect("a film");
        assert_eq!(anime.work.kind, MediaKind::Movie);
        assert_eq!(anime.name, "فيلم الحصان البري");
        assert!(anime.episodes.is_empty());
        assert_eq!(anime.playback_item.expect("a playback item").url, "https://qesset.net/movies/mustang/");
        assert_eq!(sources_of(&servers(MOVIE).expect("servers")).len(), 3);
    }

    #[test]
    fn unknown_servers_and_ids_are_left_out() {
        let found = sources_of(&[
            server("ok", "18187719019009"),
            server("express", "https://cloud.mail.ru/public/a/b"),
            server("Arab HD", "../../x"),
            server("new one", "abcd1234"),
            server("Arab HD", "xh0d0e7gc208"),
        ]);
        let urls: Vec<&str> = found.iter().map(|source| source.src.as_str()).collect();
        assert_eq!(urls, ["https://arabhd.onl/embed-xh0d0e7gc208.html", "https://ok.ru/videoembed/18187719019009"]);
        assert!(dailymotion(&[server("dailymotion", "x/../y")]).is_none());
        assert!(servers("<a href='https://qesen.net/watch?post=%%%'>x</a>").is_err());
        assert!(servers("<p>soon</p>").is_err());
    }

    #[tokio::test]
    #[ignore = "requires live qesset.net; run manually or from the live smoke workflow"]
    async fn live_pages_still_match_the_parsers() {
        let home = fetch_home().await.expect("live home parses");
        assert_eq!(home.rails.len(), 3);
        let episode = &home.rails[0].items[0];
        let series = fetch_anime(&episode.url).await.expect("a live episode leads to its series");
        assert!(!series.episodes.is_empty());

        let search = fetch_search("زهرة الثالوث").await.expect("live search parses");
        let hercai = search.iter().find(|card| card.name.contains("زهرة الثالوث")).expect("Hercai");
        let hercai = fetch_anime(&hercai.url).await.expect("live series parses");
        assert_eq!(hercai.episodes.len(), 69);
        let playback = fetch_episode(&hercai.episodes[0].url).await.expect("live episode plays");
        assert!(playback.sources.iter().any(|source| source.proxied), "a server plays in the app's player");
    }
}
