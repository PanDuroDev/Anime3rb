use dom_query::{Document, Selection};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::disk_cache::{self, IMAGES};
use crate::providers::{self, AdapterFuture, Anime3rbAdapter, Capability, ImageData, MediaKind, MediaWork, PlaybackItem, PlaybackOffer, ProviderAdapter, ProviderEntry, Transcript, ANIME3RB_PROVIDER_ID};

pub(crate) mod parsing;
mod metadata;
mod english;
pub(crate) mod search_query;
pub use metadata::{AnimeMetadata, AnimeSchedule, MaturityRating};

async fn anime3rb_anime_metadata(
    anime_url: String,
    anime_name: String,
) -> Result<Option<AnimeMetadata>, String> {
    Ok(metadata::anime_metadata(anime_url, anime_name).await)
}

async fn anime3rb_anime_schedule(
    anime_url: String,
    anime_name: String,
    today: String,
) -> Result<metadata::AnimeSchedule, String> {
    metadata::anime_schedule(anime_url, anime_name, today).await
}
mod capture;
pub(crate) mod downloads;
mod network;
pub(crate) use network::is_cloudflare_challenge;

use parsing::artwork::{
    kitsu_match_score, nogitsu_match_score, unique_best_kitsu_id, normalize_artwork_title, normalize_kitsu_title,
    parse_anizip_episode_images, parse_kitsu_episode_images, parse_nogitsu_unit_images,
};
use parsing::filler::{
    combine_filler_records, json_id, json_records, normalized_filler_status, FillerSourceRecord,
};
use parsing::sources::{
    extract_episode_player_url, extract_video_sources_from_page, parse_video_sources, PlaybackTarget, Source,
};
#[cfg(test)]
use parsing::sources::{is_premium_source, normalize_source, source_label, source_resolution};
use parsing::urls::{
    anime3rb_title_slug, kitsu_episode_page_offset, valid_anime3rb_episode_url,
    valid_anime3rb_image_url, valid_anime3rb_url, valid_vid3rb_player_url,
    valid_vid3rb_thumbnail_url, valid_video_source_url,
};
#[cfg(test)]
use parsing::urls::{valid_episode_artwork_url, valid_kitsu_image_url};

const BASE: &str = "https://anime3rb.com";

#[derive(Debug, Clone, PartialEq, Eq)]
enum ProviderError {
    LayoutChanged { flow: &'static str, expected: &'static str },
    InvalidPayload { flow: &'static str, expected: &'static str },
    ClientInitialization { client: &'static str, reason: String },
}

impl ProviderError {
    fn layout_changed(flow: &'static str, expected: &'static str) -> Self {
        Self::LayoutChanged { flow, expected }
    }

    fn invalid_payload(flow: &'static str, expected: &'static str) -> Self {
        Self::InvalidPayload { flow, expected }
    }
}

impl std::fmt::Display for ProviderError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::LayoutChanged { flow, expected } => write!(
                formatter,
                "Anime3rb provider layout changed while parsing {flow}; expected {expected}."
            ),
            Self::InvalidPayload { flow, expected } => write!(
                formatter,
                "Anime3rb provider returned an invalid {flow} payload; expected {expected}."
            ),
            Self::ClientInitialization { client, reason } => write!(
                formatter,
                "Anime3rb {client} HTTP client could not be initialized: {reason}"
            ),
        }
    }
}

impl std::error::Error for ProviderError {}
pub(crate) const IMAGE_MAX_BYTES: usize = 10 * 1024 * 1024;
/// A changed picture gets a new address, so a kept one rarely goes out of date.
pub(crate) const IMAGE_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Serialize, Clone, Debug)]
pub struct Card {
    pub name: String,
    pub url: String,
    pub image: String,
    pub episode: Option<u32>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct BrowseFilterOption {
    pub value: String,
    pub label: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct BrowseFilterOptions {
    pub genres: Vec<BrowseFilterOption>,
    pub types: Vec<BrowseFilterOption>,
}

static BROWSE_FILTER_OPTIONS_CACHE: OnceLock<tokio::sync::OnceCell<BrowseFilterOptions>> =
    OnceLock::new();

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BrowseSortOption {
    pub value: String,
    pub label: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseResult {
    pub items: Vec<Card>,
    pub sort_options: Vec<BrowseSortOption>,
    pub selected_sort: Option<String>,
    pub ascending: Option<bool>,
}

#[derive(Clone, Debug)]
struct CatalogSortControls {
    sort_property: String,
    direction_property: Option<String>,
    /// The direction is sent as "asc" or "desc" instead of true or false.
    direction_as_text: bool,
    options: Vec<BrowseSortOption>,
    selected_sort: Option<String>,
    ascending: Option<bool>,
    snapshot: Option<String>,
}

#[derive(Serialize)]
pub struct Rail {
    pub title: String,
    pub items: Vec<Card>,
}

#[derive(Serialize)]
pub struct Home {
    pub rails: Vec<Rail>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

#[derive(Default)]
struct HomeCatalogLoad {
    titles: Vec<Card>,
    warnings: Vec<String>,
    failed_pages: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub id: String,
    pub number: u32,
    pub name: String,
    pub url: String,
    pub season_id: Option<String>,
    pub season_number: Option<u32>,
    pub season_title: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Season {
    pub id: String,
    pub number: u32,
    pub title: String,
    pub episodes: Vec<Episode>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FillerInfo {
    pub status: String,
    pub sources: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Anime {
    #[serde(flatten)]
    pub work: MediaWork,
    /// Kept for consumers that still use the pre-provider title field.
    pub name: String,
    pub episodes: Vec<Episode>,
    pub seasons: Vec<Season>,
    pub playback_item: Option<PlaybackItem>,
    pub related: Vec<Card>,
}

#[derive(Serialize)]
pub struct EpisodeData {
    pub sources: Vec<Source>,
    pub poster: String,
    pub thumbs: String,
    pub thumbnail_page: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript: Option<Transcript>,
}

#[derive(Serialize)]
pub struct ThumbnailData {
    pub poster: String,
    pub thumbs: String,
}

#[derive(Clone)]
struct ArtworkCacheEntry {
    value: String,
    expires_at: Instant,
}

static ARTWORK_CACHE: OnceLock<Mutex<HashMap<String, ArtworkCacheEntry>>> = OnceLock::new();
static EPISODE_ARTWORK_SEMAPHORE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();

const KITSU_API: &str = network::KITSU_API;
const ANIZIP_API: &str = "https://api.ani.zip";
const NOGITSU_API: &str = network::NOGITSU_API;
const ARTWORK_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const KITSU_PAGE_SIZE: u32 = 20;
const NOGITSU_PAGE_SIZE: u32 = 24;

fn artwork_cache_get(key: &str) -> Option<String> {
    let remembered = {
        let mut cache = ARTWORK_CACHE
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .ok()?;
        let now = Instant::now();
        let value = cache
            .get(key)
            .filter(|entry| entry.expires_at > now)
            .map(|entry| entry.value.clone());
        if value.is_none() {
            cache.remove(key);
        }
        value
    };
    remembered.or_else(|| {
        // From an earlier start: for what is left of its day.
        let kept = disk_cache::ARTWORK.get_now(key, ARTWORK_CACHE_TTL)?;
        let value = String::from_utf8(kept.body).ok()?;
        artwork_remember(key.to_owned(), value.clone(), ARTWORK_CACHE_TTL.saturating_sub(kept.age));
        Some(value)
    })
}

fn artwork_cache_put(key: String, value: String) {
    disk_cache::ARTWORK.put(&key, value.clone().into_bytes());
    artwork_remember(key, value, ARTWORK_CACHE_TTL);
}

fn artwork_remember(key: String, value: String, time_left: Duration) {
    if let Ok(mut cache) = ARTWORK_CACHE
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
    {
        let now = Instant::now();
        cache.retain(|_, entry| entry.expires_at > now);
        if cache.len() >= 1_000 {
            cache.clear();
        }
        cache.insert(
            key,
            ArtworkCacheEntry {
                value,
                expires_at: now + time_left,
            },
        );
    }
}

async fn resolve_kitsu_anime_id(anime_url: &str, anime_name: &str) -> Result<String, String> {
    let slug = anime3rb_title_slug(anime_url)?;
    let wanted_name = normalize_kitsu_title(anime_name);
    let wanted_slug = normalize_kitsu_title(&slug);
    let cache_key = format!("anime-id:{slug}:{wanted_name}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        return if cached == "!" {
            Err("No exact Kitsu match was found for this anime".to_string())
        } else {
            Ok(cached)
        };
    }

    let fallback_name = slug.replace('-', " ");
    let search = urlencoding::encode(if anime_name.trim().is_empty() {
        &fallback_name
    } else {
        anime_name
    });
    let endpoint = format!(
        "{KITSU_API}/anime?filter%5Btext%5D={search}&page%5Blimit%5D=10"
    );
    let payload = network::kitsu_json(&endpoint).await?;
    let records = payload
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "Kitsu returned no anime results".to_string())?;

    let best = unique_best_kitsu_id(records, &wanted_name, &wanted_slug);

    match best {
        Some(id) => {
            artwork_cache_put(cache_key, id.clone());
            Ok(id)
        }
        None => {
            artwork_cache_put(cache_key, "!".to_string());
            Err("No exact Kitsu match was found for this anime".to_string())
        }
    }
}


async fn resolve_kitsu_anilist_id(kitsu_id: &str) -> Result<String, String> {
    let cache_key = format!("anilist-id:{kitsu_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        return if cached == "!" {
            Err("Kitsu has no AniList mapping for this anime".to_string())
        } else {
            Ok(cached)
        };
    }

    let endpoint = format!("{KITSU_API}/anime/{kitsu_id}/mappings?page%5Blimit%5D=20");
    let payload = network::kitsu_json(&endpoint).await?;
    let id = payload
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|record| s(record.pointer("/attributes/externalSite")) == "anilist/anime")
        .map(|record| s(record.pointer("/attributes/externalId")))
        .filter(|value| !value.is_empty() && value.chars().all(|character| character.is_ascii_digit()));

    match id {
        Some(id) => {
            artwork_cache_put(cache_key, id.clone());
            Ok(id)
        }
        None => {
            artwork_cache_put(cache_key, "!".to_string());
            Err("Kitsu has no AniList mapping for this anime".to_string())
        }
    }
}


const ANIFILLERPEDIA_API: &str = "https://anifillerpedia.wiki/api/v1";
const FILLERLISTS_API: &str = "https://fillerlists.com/api/v1";

async fn anifillerpedia_episodes(
    anilist_id: &str,
) -> Result<HashMap<u32, FillerSourceRecord>, String> {
    let cache_key = format!("anifillerpedia-episodes:{anilist_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if cached == "!" {
            return Ok(HashMap::new());
        }
        if let Ok(records) = serde_json::from_str::<HashMap<u32, FillerSourceRecord>>(&cached) {
            return Ok(records);
        }
    }

    let search_url = format!("{ANIFILLERPEDIA_API}/series?anilist_id={anilist_id}&limit=10");
    let payload = network::filler_json(&search_url).await?;
    let series_id = json_records(&payload)
        .and_then(|items| {
            items.iter().find(|item| {
                json_id(item.get("anilist_id")).as_deref() == Some(anilist_id)
            })
        })
        .and_then(|item| json_id(item.get("id")));

    let Some(series_id) = series_id else {
        artwork_cache_put(cache_key, "!".to_string());
        return Ok(HashMap::new());
    };

    let episodes_url = format!("{ANIFILLERPEDIA_API}/series/{series_id}/episodes");
    let payload = network::filler_json(&episodes_url).await?;
    let mut records = HashMap::new();
    if let Some(episodes) = json_records(&payload) {
        for episode in episodes {
            let Some(number) = episode
                .get("episode_number")
                .and_then(Value::as_u64)
                .and_then(|number| u32::try_from(number).ok())
            else {
                continue;
            };
            let Some(status) = episode
                .get("status")
                .and_then(Value::as_str)
                .and_then(normalized_filler_status)
            else {
                continue;
            };
            records.insert(
                number,
                FillerSourceRecord {
                    status,
                    source_count: episode
                        .pointer("/citation/source_count")
                        .and_then(Value::as_u64)
                        .and_then(|count| u32::try_from(count).ok()),
                    note: episode
                        .pointer("/citation/methodology_note")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                },
            );
        }
    }

    if let Ok(serialized) = serde_json::to_string(&records) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(records)
}

async fn anizip_tvdb_id(anilist_id: &str) -> Result<Option<u64>, String> {
    let cache_key = format!("anizip-tvdb-id:{anilist_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        return Ok(cached.parse::<u64>().ok());
    }

    let url = format!("{ANIZIP_API}/mappings?anilist_id={anilist_id}");
    let payload = network::filler_json(&url).await?;
    let id = payload
        .pointer("/mappings/thetvdb_id")
        .and_then(Value::as_u64)
        .or_else(|| payload.pointer("/mappings/thetvdb_id").and_then(Value::as_str).and_then(|value| value.parse().ok()))
        .or_else(|| payload.pointer("/mappings/thetvdbId").and_then(Value::as_u64));

    artwork_cache_put(
        cache_key,
        id.map(|value| value.to_string()).unwrap_or_else(|| "!".to_string()),
    );
    Ok(id)
}

async fn fillerlists_episodes(
    tvdb_id: u64,
) -> Result<HashMap<u32, FillerSourceRecord>, String> {
    let cache_key = format!("fillerlists-episodes:{tvdb_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if cached == "!" {
            return Ok(HashMap::new());
        }
        if let Ok(records) = serde_json::from_str::<HashMap<u32, FillerSourceRecord>>(&cached) {
            return Ok(records);
        }
    }

    let lookup_url = format!("{FILLERLISTS_API}/shows?tvdb={tvdb_id}");
    let payload = network::filler_json(&lookup_url).await?;
    let show = payload
        .get("shows")
        .and_then(Value::as_array)
        .and_then(|shows| {
            shows.iter().find(|show| {
                show.pointer("/ids/tvdb")
                    .and_then(Value::as_u64)
                    .map(|id| id == tvdb_id)
                    .unwrap_or(false)
            })
        });
    let slug = show
        .and_then(|show| show.get("show").and_then(Value::as_str))
        .filter(|slug| {
            !slug.is_empty()
                && slug
                    .chars()
                    .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-')
        });

    let Some(slug) = slug else {
        artwork_cache_put(cache_key, "!".to_string());
        return Ok(HashMap::new());
    };

    let data_url = format!("https://fillerlists.com/data/{slug}.json");
    let payload = network::filler_json(&data_url).await?;
    let mut records = HashMap::new();
    if let Some(episodes) = payload.get("episodes").and_then(Value::as_array) {
        for episode in episodes {
            let Some(number) = episode
                .get("n")
                .and_then(Value::as_u64)
                .and_then(|number| u32::try_from(number).ok())
            else {
                continue;
            };
            let Some(status) = episode
                .get("type")
                .and_then(Value::as_str)
                .and_then(normalized_filler_status)
            else {
                // FillerLists uses "unknown" when its own reference sources disagree or are missing.
                continue;
            };
            records.insert(
                number,
                FillerSourceRecord {
                    status,
                    source_count: None,
                    note: None,
                },
            );
        }
    }

    if let Ok(serialized) = serde_json::to_string(&records) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(records)
}


async fn anime_filler_classifications(
    anime_url: &str,
    anime_name: &str,
) -> HashMap<u32, FillerInfo> {
    let Ok(kitsu_id) = resolve_kitsu_anime_id(anime_url, anime_name).await else {
        return HashMap::new();
    };
    let Ok(anilist_id) = resolve_kitsu_anilist_id(&kitsu_id).await else {
        return HashMap::new();
    };

    // Look up both independent references concurrently, then use TVDB only for the FillerLists fallback.
    let (anifiller_result, tvdb_result) = tokio::join!(
        anifillerpedia_episodes(&anilist_id),
        anizip_tvdb_id(&anilist_id)
    );
    let anifillerpedia = anifiller_result.unwrap_or_default();
    let fillerlists = match tvdb_result.ok().flatten() {
        Some(tvdb_id) => fillerlists_episodes(tvdb_id).await.unwrap_or_default(),
        None => HashMap::new(),
    };

    let mut classifications = HashMap::new();
    for (number, record) in &anifillerpedia {
        if let Some(info) = combine_filler_records(
            Some(record),
            fillerlists.get(number),
        ) {
            classifications.insert(*number, info);
        }
    }
    for (number, record) in &fillerlists {
        if !classifications.contains_key(number) {
            if let Some(info) = combine_filler_records(None, Some(record)) {
                classifications.insert(*number, info);
            }
        }
    }
    classifications
}


async fn anizip_episode_images(anilist_id: &str) -> Result<HashMap<u32, String>, String> {
    let cache_key = format!("anizip-episodes:{anilist_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if let Ok(images) = serde_json::from_str::<HashMap<u32, String>>(&cached) {
            return Ok(images);
        }
    }

    let Some(payload) = network::anizip_json(anilist_id).await? else {
        artwork_cache_put(cache_key, "{}".to_string());
        return Ok(HashMap::new());
    };
    let images = parse_anizip_episode_images(&payload);
    if let Ok(serialized) = serde_json::to_string(&images) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(images)
}


async fn resolve_nogitsu_work_id(
    anime_url: &str,
    anime_name: &str,
) -> Result<String, String> {
    let slug = anime3rb_title_slug(anime_url)?;
    let wanted_name = normalize_artwork_title(anime_name);
    let wanted_slug = normalize_artwork_title(&slug);
    let cache_key = format!("nogitsu-work:{slug}:{wanted_name}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        return if cached == "!" {
            Err("No exact Nogitsu anime match was found".to_string())
        } else {
            Ok(cached)
        };
    }

    let fallback_name = slug.replace('-', " ");
    let query = urlencoding::encode(if anime_name.trim().is_empty() {
        &fallback_name
    } else {
        anime_name
    });
    let endpoint = format!("{NOGITSU_API}/search/works?q={query}&medium=anime&limit=10");
    let payload = network::nogitsu_json(&endpoint).await?;
    let best = payload
        .get("hits")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|item| (nogitsu_match_score(item, &wanted_name, &wanted_slug), item))
        .filter(|(score, _)| *score > 0)
        .max_by_key(|(score, _)| *score)
        .map(|(_, item)| s(item.get("id")))
        .filter(|id| !id.is_empty());

    match best {
        Some(id) => {
            artwork_cache_put(cache_key, id.clone());
            Ok(id)
        }
        None => {
            artwork_cache_put(cache_key, "!".to_string());
            Err("No exact Nogitsu anime match was found".to_string())
        }
    }
}


async fn nogitsu_episode_page(
    work_id: &str,
    episode_number: u32,
) -> Result<HashMap<u32, String>, String> {
    let first = (episode_number.saturating_sub(1) / NOGITSU_PAGE_SIZE) * NOGITSU_PAGE_SIZE + 1;
    let last = first + NOGITSU_PAGE_SIZE - 1;
    let cache_key = format!("nogitsu-unit-images:{work_id}:{first}-{last}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if let Ok(images) = serde_json::from_str::<HashMap<u32, String>>(&cached) {
            return Ok(images);
        }
    }

    let endpoint = format!("{NOGITSU_API}/works/{work_id}/unit-images?from={first}&to={last}");
    let payload = network::nogitsu_json(&endpoint).await?;
    let images = parse_nogitsu_unit_images(&payload);
    if let Ok(serialized) = serde_json::to_string(&images) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(images)
}

async fn kitsu_episode_page(
    anime_id: &str,
    episode_number: u32,
) -> Result<HashMap<u32, String>, String> {
    let offset = kitsu_episode_page_offset(episode_number);
    let cache_key = format!("episode-page:{anime_id}:{offset}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if let Ok(images) = serde_json::from_str::<HashMap<u32, String>>(&cached) {
            return Ok(images);
        }
    }

    let endpoint = format!(
        "{KITSU_API}/anime/{anime_id}/episodes?page%5Blimit%5D={KITSU_PAGE_SIZE}&page%5Boffset%5D={offset}"
    );
    let payload = network::kitsu_json(&endpoint).await?;
    let images = parse_kitsu_episode_images(&payload);

    if let Ok(serialized) = serde_json::to_string(&images) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(images)
}

async fn anime3rb_episode_catalog_thumbnail(
    anime_url: String,
    anime_name: String,
    episode_number: u32,
) -> Result<String, String> {
    if episode_number == 0 {
        return Ok(String::new());
    }
    let semaphore = Arc::clone(
        EPISODE_ARTWORK_SEMAPHORE.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1))),
    );
    let _permit = semaphore.acquire_owned().await.map_err(|error| error.to_string())?;
    if let Ok(kitsu_id) = resolve_kitsu_anime_id(&anime_url, &anime_name).await {
        if let Ok(images) = kitsu_episode_page(&kitsu_id, episode_number).await {
            if let Some(image) = images.get(&episode_number) { return Ok(image.clone()); }
        }
        if let Ok(anilist_id) = resolve_kitsu_anilist_id(&kitsu_id).await {
            if let Ok(images) = anizip_episode_images(&anilist_id).await {
                if let Some(image) = images.get(&episode_number) { return Ok(image.clone()); }
            }
        }
    }
    if let Ok(work_id) = resolve_nogitsu_work_id(&anime_url, &anime_name).await {
        if let Ok(images) = nogitsu_episode_page(&work_id, episode_number).await {
            if let Some(image) = images.get(&episode_number) { return Ok(image.clone()); }
        }
    }
    Ok(String::new())
}

/// Building a pattern costs far more than using it, so each is built once.
fn pattern(source: &str) -> Regex {
    Regex::new(source).expect("the app's own patterns are valid")
}

static TAG: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?is)<[^>]+>"));

fn thumbnail_data(page: &str) -> ThumbnailData {
    static POSTER: LazyLock<Regex> =
        LazyLock::new(|| pattern(r#"https://thumbnails\.vid3rb\.com/[^'"\\]+/thumbnail\.001\.jpeg"#));
    static THUMBS: LazyLock<Regex> =
        LazyLock::new(|| pattern(r#"https://thumbnails\.vid3rb\.com/[^'"\\]+/thumbnails\.vtt"#));
    ThumbnailData {
        poster: POSTER.find(page).map(|m| m.as_str().to_string()).unwrap_or_default(),
        thumbs: THUMBS.find(page).map(|m| m.as_str().to_string()).unwrap_or_default(),
    }
}

async fn get(url: &str) -> Result<String, String> {
    network::get(url).await
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Read schema.org data from script elements using the parsed HTML tree.
fn ld_nodes(html: &str) -> Vec<Value> {
    let document = Document::from(html);
    let mut nodes = Vec::new();
    for script in document.select("script[type='application/ld+json']").iter() {
        let raw = script.text().to_string();
        let Ok(value) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        match value.get("@graph") {
            Some(Value::Array(items)) => nodes.extend(items.iter().cloned()),
            _ => nodes.push(value),
        }
    }
    nodes
}

fn s(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().to_string()
}


/// JSON-LD allows an image to be a URL string, an ImageObject, or an array of either.
fn image_url(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(url)) => url.trim().to_string(),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| image_url(Some(item)))
            .find(|url| !url.is_empty())
            .unwrap_or_default(),
        Some(Value::Object(object)) => {
            for key in ["url", "contentUrl", "thumbnailUrl", "image"] {
                let url = image_url(object.get(key));
                if !url.is_empty() {
                    return url;
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}

fn episode_number(url: &str) -> Option<u32> {
    url.rsplit('/').next()?.parse().ok()
}

fn card(value: &Value) -> Card {
    let url = s(value.get("url"));
    let mut name = s(value.get("name"));
    // Episode titles carry an Arabic suffix ("… الحلقة 8") that the card already shows as a badge.
    if url.contains("/episode/") {
        if let Some(cut) = name.rfind("الحلقة") {
            name.truncate(cut);
            name = name.trim().to_string();
        }
    }
    Card {
        name,
        image: image_url(value.get("image")),
        episode: episode_number(&url),
        url,
    }
}

fn list_items(node: &Value) -> Vec<Card> {
    node.get("itemListElement")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(card).collect())
        .unwrap_or_default()
}


#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ProviderCardKind {
    Catalog,
    Episode,
}

fn resolve_provider_url(raw: &str) -> Option<reqwest::Url> {
    let base = reqwest::Url::parse(BASE).ok()?;
    let url = base.join(raw.trim()).ok()?;
    let host = url.host_str()?;
    if url.scheme() != "https"
        || !matches!(host, "anime3rb.com" | "www.anime3rb.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
    {
        return None;
    }
    Some(url)
}

fn safe_provider_slug(value: &str) -> bool {
    !value.is_empty()
        && value.chars().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
        })
}

fn canonical_card_url(raw: &str, kind: ProviderCardKind) -> Option<String> {
    let mut url = resolve_provider_url(raw)?;
    let segments: Vec<String> = url
        .path_segments()?
        .filter(|segment| !segment.is_empty())
        .map(str::to_string)
        .collect();

    let valid = match (kind, segments.as_slice()) {
        (ProviderCardKind::Catalog, [section, slug]) => {
            section == "titles" && safe_provider_slug(slug)
        }
        (ProviderCardKind::Episode, [section, slug, number]) => {
            section == "episode"
                && safe_provider_slug(slug)
                && number.parse::<u32>().is_ok_and(|number| number > 0)
        }
        _ => false,
    };
    if !valid {
        return None;
    }

    url.set_query(None);
    url.set_fragment(None);
    Some(format!("{BASE}/{}", segments.join("/")))
}

fn normalize_card_image(raw: &str) -> Option<String> {
    let base = reqwest::Url::parse(BASE).ok()?;
    let url = base.join(raw.trim()).ok()?;
    if !matches!(url.scheme(), "https" | "http")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    Some(url.to_string())
}

fn normalized_card_title(raw: &str, kind: ProviderCardKind) -> String {
    let mut title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if kind == ProviderCardKind::Episode {
        if let Some(cut) = title.rfind("الحلقة") {
            title.truncate(cut);
            title = title.trim().to_string();
        }
    }
    title
}

fn first_attribute(element: &Selection<'_>, names: &[&str]) -> Option<String> {
    names.iter().find_map(|name| {
        element
            .attr(name)
            .map(|value| value.to_string())
            .filter(|value| !value.trim().is_empty())
    })
}

fn first_srcset_url(value: &str) -> Option<String> {
    value
        .split(',')
        .next()
        .and_then(|candidate| candidate.split_whitespace().next())
        .map(str::trim)
        .filter(|candidate| !candidate.is_empty())
        .map(str::to_string)
}

fn image_url_from_element(element: &Selection<'_>) -> Option<String> {
    for name in [
        "data-lazy-src",
        "data-src",
        "data-original",
        "data-original-src",
        "data-srcset",
        "srcset",
        "src",
    ] {
        let Some(raw) = element.attr(name).map(|value| value.to_string()) else {
            continue;
        };
        let candidate = if name.contains("srcset") {
            first_srcset_url(&raw)
        } else {
            Some(raw)
        };
        if let Some(url) = candidate.as_deref().and_then(normalize_card_image) {
            return Some(url);
        }
    }
    None
}

fn card_from_link(link: &Selection<'_>, kind: ProviderCardKind) -> Option<Card> {
    let href = link.attr("href")?.to_string();
    let url = canonical_card_url(&href, kind)?;

    let image = link
        .select("img, picture source")
        .iter()
        .find_map(|element| image_url_from_element(&element))?;
    let image_element = link.select("img").iter().next();

    let heading = link
        .select("h1, h2, h3, h4, [data-title], .title-name, .title")
        .iter()
        .next()
        .map(|element| element.text().to_string());
    let name = heading
        .filter(|value| !value.trim().is_empty())
        .or_else(|| first_attribute(link, &["data-title", "aria-label", "title"]))
        .or_else(|| {
            image_element
                .as_ref()
                .and_then(|image| image.attr("alt").map(|value| value.to_string()))
        })?;
    let name = normalized_card_title(&name, kind);
    if name.is_empty() || image.is_empty() {
        return None;
    }

    Some(Card {
        name,
        url: url.clone(),
        image,
        episode: if kind == ProviderCardKind::Episode {
            episode_number(&url)
        } else {
            None
        },
    })
}

fn json_type(node: &Value) -> &str {
    node.get("@type").and_then(Value::as_str).unwrap_or_default()
}

fn jsonld_list_entries(list: &Value) -> Option<&Vec<Value>> {
    list.get("itemListElement").and_then(Value::as_array)
}

fn cards_from_jsonld(
    nodes: &[Value],
    kind: ProviderCardKind,
) -> (Option<Vec<Card>>, bool) {
    let mut candidates: Vec<(usize, Vec<Card>)> = Vec::new();
    let mut explicit_empty = false;

    for node in nodes {
        let list = match kind {
            ProviderCardKind::Episode if json_type(node) == "ItemList" => Some(node),
            ProviderCardKind::Catalog if json_type(node) == "CollectionPage" => {
                node.get("mainEntity")
            }
            ProviderCardKind::Catalog if json_type(node) == "ItemList" => Some(node),
            _ => None,
        };
        let Some(list) = list else { continue };
        let Some(entries) = jsonld_list_entries(list) else { continue };
        if entries.is_empty() {
            explicit_empty = true;
            continue;
        }

        let mut cards = Vec::new();
        for entry in entries {
            let item = entry.get("item").unwrap_or(entry);
            let parsed = card(item);
            let Some(url) = canonical_card_url(&parsed.url, kind) else {
                continue;
            };
            let Some(image) = normalize_card_image(&parsed.image) else {
                continue;
            };
            let name = normalized_card_title(&parsed.name, kind);
            if name.is_empty() {
                continue;
            }
            cards.push(Card {
                name,
                url: url.clone(),
                image,
                episode: if kind == ProviderCardKind::Episode {
                    episode_number(&url)
                } else {
                    None
                },
            });
        }
        if !cards.is_empty() {
            candidates.push((entries.len(), cards));
        }
    }

    let selected = candidates
        .into_iter()
        .max_by_key(|(count, _)| *count)
        .map(|(_, cards)| cards);
    (selected, explicit_empty)
}

fn has_explicit_empty_state(document: &Document) -> bool {
    if document
        .select(".empty-state, .empty-results, .no-results, [data-empty-state], [data-testid='empty-state']")
        .exists()
    {
        return true;
    }

    let text = document.text().to_string().to_lowercase();
    [
        "no results",
        "no matching titles",
        "لا توجد نتائج",
        "لم يتم العثور على نتائج",
        "لا يوجد نتائج",
    ]
    .iter()
    .any(|message| text.contains(&message.to_lowercase()))
}

fn parse_provider_cards(
    html: &str,
    kind: ProviderCardKind,
    flow: &'static str,
) -> Result<Vec<Card>, ProviderError> {
    let document = Document::from(html);
    let mut invalid_json_ld = false;
    let mut nodes = Vec::new();

    for script in document.select("script[type='application/ld+json']").iter() {
        let raw = script.text().to_string();
        match serde_json::from_str::<Value>(&raw) {
            Ok(value) => match value.get("@graph") {
                Some(Value::Array(items)) => nodes.extend(items.iter().cloned()),
                _ => nodes.push(value),
            },
            Err(_) => invalid_json_ld = true,
        }
    }

    let (jsonld_cards, explicit_jsonld_empty) = cards_from_jsonld(&nodes, kind);
    if let Some(cards) = jsonld_cards {
        return Ok(cards);
    }

    let mut seen = HashSet::new();
    let cards: Vec<Card> = document
        .select("a[href]")
        .iter()
        .filter_map(|link| card_from_link(&link, kind))
        .filter(|item| seen.insert(item.url.clone()))
        .collect();
    if !cards.is_empty() {
        return Ok(cards);
    }

    if explicit_jsonld_empty || has_explicit_empty_state(&document) {
        return Ok(Vec::new());
    }

    if invalid_json_ld {
        return Err(ProviderError::invalid_payload(
            flow,
            "valid schema.org JSON-LD or recognizable catalog card markup",
        ));
    }

    Err(ProviderError::layout_changed(
        flow,
        "a schema.org catalog list, provider title/episode cards, or an explicit empty-state marker",
    ))
}

/// One structural card parser serves the Home, Browse, and Search flows.
fn parse_home_episode_cards(html: &str) -> Result<Vec<Card>, ProviderError> {
    parse_provider_cards(html, ProviderCardKind::Episode, "home episodes")
}

fn extract_catalog_cards(html: &str) -> Result<Vec<Card>, ProviderError> {
    parse_provider_cards(html, ProviderCardKind::Catalog, "browse")
}

fn extract_search_cards(html: &str) -> Result<Vec<Card>, ProviderError> {
    parse_provider_cards(html, ProviderCardKind::Catalog, "search")
}

/// Parse the provider's initial Browse response without making a network request.
#[cfg(test)]
fn parse_browse_page_html(html: &str) -> Result<BrowseResult, ProviderError> {
    browse_result(html, parse_catalog_sort_controls(html))
}

fn browse_result(html: &str, controls: Option<CatalogSortControls>) -> Result<BrowseResult, ProviderError> {
    let items = extract_catalog_cards(html)?;

    Ok(BrowseResult {
        items,
        sort_options: controls.as_ref().map(|value| value.options.clone()).unwrap_or_default(),
        selected_sort: controls.as_ref().and_then(|value| value.selected_sort.clone()),
        ascending: controls.and_then(|value| value.ascending),
    })
}

/// Fetch the three independent catalog pages together. The fixed fan-out bounds concurrency to three requests.
async fn load_home_catalog_pages<F, Fut>(fetch_page: F) -> HomeCatalogLoad
where
    F: Fn(u32) -> Fut,
    Fut: Future<Output = Result<Vec<Card>, String>>,
{
    let (page_one, page_two, page_three) =
        tokio::join!(fetch_page(1), fetch_page(2), fetch_page(3));
    merge_home_catalog_pages(vec![(1, page_one), (2, page_two), (3, page_three)])
}

fn merge_home_catalog_pages(
    mut page_results: Vec<(u32, Result<Vec<Card>, String>)>,
) -> HomeCatalogLoad {
    // Completion order must not affect the visible catalog order.
    page_results.sort_by_key(|(page, _)| *page);

    let mut catalog = HomeCatalogLoad::default();
    for (page, result) in page_results {
        match result {
            Ok(mut items) => catalog.titles.append(&mut items),
            Err(error) => {
                eprintln!("[home] Catalog page {page} failed: {error}");
                catalog.failed_pages += 1;
                // Keep diagnostics useful without forwarding upstream error details to the UI.
                catalog.warnings.push(format!("Catalog page {page} could not be loaded."));
            }
        }
    }
    catalog.titles.truncate(60);
    catalog
}

fn build_home(episodes: Vec<Card>, catalog: HomeCatalogLoad) -> Result<Home, String> {
    let HomeCatalogLoad {
        titles,
        warnings,
        failed_pages,
    } = catalog;

    if episodes.is_empty() && titles.is_empty() && failed_pages > 0 {
        return Err("Home content could not be loaded. Please check your connection and try again.".to_string());
    }

    let mut rails = Vec::new();
    if !episodes.is_empty() {
        rails.push(Rail { title: "Latest episodes".into(), items: episodes });
    }
    if !titles.is_empty() {
        rails.push(Rail { title: "Recently added".into(), items: titles });
    }
    Ok(Home { rails, warnings })
}

async fn anime3rb_home() -> Result<Home, String> {
    let episodes = async {
        let html = get(&format!("{BASE}/")).await?;
        let mut episodes = parse_home_episode_cards(&html).map_err(|error| error.to_string())?;
        episodes.truncate(30);
        Ok::<_, String>(episodes)
    };
    let catalog = async { Ok(load_home_catalog_pages(browse_home_page).await) };
    let (episodes, catalog) = tokio::try_join!(episodes, catalog)?;
    build_home(episodes, catalog)
}

/// Posters only load from a page whose referer is anime3rb itself, so the webview proxies them.
/// Fetch the thumbnail WebVTT through Rust so the player is not blocked by CDN CORS rules.
async fn anime3rb_thumbnail_info(url: String) -> Result<ThumbnailData, String> {
    if !valid_vid3rb_player_url(&url) { return Err("Unsupported player page URL".to_string()); }
    let mut latest = ThumbnailData { poster: String::new(), thumbs: String::new() };
    let mut last_error = String::from("Thumbnail metadata was not available");
    for _ in 0..3 {
        match get(&url).await {
            Ok(page) => {
                latest = thumbnail_data(&page);
                if !latest.thumbs.is_empty() { return Ok(latest); }
            }
            Err(error) => last_error = error,
        }
    }
    if !latest.poster.is_empty() || !latest.thumbs.is_empty() { Ok(latest) } else { Err(last_error) }
}

async fn anime3rb_thumbnail_vtt(url: String) -> Result<String, String> {
    if !valid_vid3rb_thumbnail_url(&url) { return Err("Unsupported thumbnail URL".to_string()); }
    get(&url).await
}

async fn anime3rb_subtitle_track(url: String, format: String) -> Result<String, String> {
    if !valid_video_source_url(&url) {
        return Err("Unsupported subtitle URL".to_owned());
    }

    let format = format.trim().to_ascii_lowercase();
    if !matches!(format.as_str(), "vtt" | "srt" | "text/vtt" | "subrip" | "application/x-subrip") {
        return Err("Unsupported subtitle format; expected VTT or SRT".to_owned());
    }

    let mut response = network::scraper_client()
        .map_err(|error| error.to_string())?
        .get(&url)
        .header("accept", "text/vtt, text/plain, application/x-subrip, application/octet-stream")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Subtitle request failed with HTTP {}", response.status()));
    }
    if response.content_length().is_some_and(|length| length > 2 * 1024 * 1024) {
        return Err("Subtitle file exceeds the 2 MiB size limit".to_owned());
    }

    let content_type = response.headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !(content_type.contains("text/vtt")
        || content_type.contains("text/plain")
        || content_type.contains("application/x-subrip")
        || content_type.contains("application/octet-stream"))
    {
        return Err("The provider returned an unsupported subtitle content type".to_owned());
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        let new_len = bytes.len().checked_add(chunk.len())
            .ok_or_else(|| "Subtitle response size overflow".to_owned())?;
        if new_len > 2 * 1024 * 1024 {
            return Err("Subtitle file exceeds the 2 MiB size limit".to_owned());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = std::str::from_utf8(&bytes)
        .map_err(|_| "Subtitle file is not valid UTF-8".to_owned())?;
    parsing::tracks::normalize_subtitle_payload(body, &format)
}

fn validate_image_content_length(content_length: Option<u64>) -> Result<(), String> {
    if content_length.is_some_and(|length| length > IMAGE_MAX_BYTES as u64) {
        return Err(format!(
            "Image exceeds the maximum allowed size of {} MiB",
            IMAGE_MAX_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

fn append_limited_image_chunk(buffer: &mut Vec<u8>, chunk: &[u8]) -> Result<(), String> {
    let new_len = buffer
        .len()
        .checked_add(chunk.len())
        .ok_or_else(|| "Image response size overflow".to_string())?;
    if new_len > IMAGE_MAX_BYTES {
        return Err(format!(
            "Image exceeds the maximum allowed size of {} MiB",
            IMAGE_MAX_BYTES / (1024 * 1024)
        ));
    }
    buffer.extend_from_slice(chunk);
    Ok(())
}

/// Some pages still list posters over plain HTTP; fetch those over HTTPS.
fn https_image_url(url: &str) -> String {
    match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_owned(),
    }
}

/// Frames raw image bytes for the webview: one length byte, the MIME type,
/// then the image. Posters used to cross the bridge as base64 data URLs,
/// a third larger and kept by the page as long strings.
pub(crate) fn frame_image_bytes(mime: &str, bytes: Vec<u8>) -> Vec<u8> {
    let mime = if mime.len() <= u8::MAX as usize { mime } else { "image/jpeg" };
    let mut framed = Vec::with_capacity(1 + mime.len() + bytes.len());
    framed.push(mime.len() as u8);
    framed.extend_from_slice(mime.as_bytes());
    framed.extend(bytes);
    framed
}

/// A poster of any provider, framed: from the device when it was shown
/// before, so a start with the same posters downloads none of them.
async fn framed_image(url: &str, provider: Option<&str>) -> Result<Vec<u8>, String> {
    let url = url.trim();
    if let Some(kept) = IMAGES.get(url, IMAGE_MAX_AGE).await {
        return Ok(kept.body);
    }
    let provider = provider.or_else(|| providers::provider_for_image_url(url));
    let (mime, bytes) = providers::resolve(provider)?.image(url.to_owned()).await?;
    let framed = frame_image_bytes(&mime, bytes);
    IMAGES.put(url, framed.clone());
    Ok(framed)
}

fn framed_data_url(framed: &[u8]) -> Option<String> {
    use base64::Engine;
    let (&mime_length, rest) = framed.split_first()?;
    let (mime, bytes) = rest.split_at_checked(mime_length.into())?;
    let mime = std::str::from_utf8(mime).ok()?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn image_bytes(url: String) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(framed_image(&url, None).await?))
}

async fn fetch_anime3rb_image(url: String) -> Result<ImageData, String> {
    let url = https_image_url(url.trim());
    if !valid_anime3rb_image_url(&url) { return Err("Unsupported image URL".to_string()); }
    let mut res = network::image_response(&url).await?;
    if !res.status().is_success() { return Err(format!("HTTP {}", res.status())); }
    validate_image_content_length(res.content_length())?;
    let mime = res.headers().get("content-type").and_then(|value| value.to_str().ok()).unwrap_or("image/jpeg").to_string();
    if !mime.to_ascii_lowercase().starts_with("image/") { return Err(format!("Unexpected image content type: {mime}")); }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|error| error.to_string())? {
        append_limited_image_chunk(&mut bytes, &chunk)?;
    }
    if bytes.is_empty() { return Err("The image response was empty".to_string()); }
    Ok((mime, bytes))
}

#[cfg(test)]
mod image_response_limit_tests {
    use super::{
        append_limited_image_chunk, validate_image_content_length, IMAGE_MAX_BYTES,
    };

    #[test]
    fn accepts_declared_lengths_at_or_below_the_limit() {
        assert!(validate_image_content_length(Some(IMAGE_MAX_BYTES as u64)).is_ok());
        assert!(validate_image_content_length(Some((IMAGE_MAX_BYTES - 1) as u64)).is_ok());
        assert!(validate_image_content_length(None).is_ok());
    }

    #[test]
    fn rejects_oversized_declared_lengths() {
        assert!(validate_image_content_length(Some(IMAGE_MAX_BYTES as u64 + 1)).is_err());
    }

    #[test]
    fn accepts_chunked_bodies_below_and_exactly_at_the_limit() {
        let mut below = Vec::new();
        append_limited_image_chunk(&mut below, &vec![0; IMAGE_MAX_BYTES - 1]).unwrap();
        assert_eq!(below.len(), IMAGE_MAX_BYTES - 1);

        let mut exact = Vec::new();
        append_limited_image_chunk(&mut exact, &vec![0; IMAGE_MAX_BYTES / 2]).unwrap();
        append_limited_image_chunk(&mut exact, &vec![0; IMAGE_MAX_BYTES / 2]).unwrap();
        assert_eq!(exact.len(), IMAGE_MAX_BYTES);
    }

    #[test]
    fn rejects_a_chunk_that_crosses_the_limit() {
        let mut body = Vec::new();
        append_limited_image_chunk(&mut body, &vec![0; IMAGE_MAX_BYTES - 4]).unwrap();
        assert!(append_limited_image_chunk(&mut body, &[0; 5]).is_err());
        assert_eq!(body.len(), IMAGE_MAX_BYTES - 4);
    }

    #[test]
    fn rejects_a_body_that_exceeds_an_inaccurate_content_length() {
        // The server claims the body is within the limit, but sends one extra byte.
        assert!(validate_image_content_length(Some((IMAGE_MAX_BYTES - 1) as u64)).is_ok());
        let mut body = Vec::new();
        append_limited_image_chunk(&mut body, &vec![0; IMAGE_MAX_BYTES]).unwrap();
        assert!(append_limited_image_chunk(&mut body, &[1]).is_err());
    }

    #[test]
    fn rejects_over_limit_without_content_length_across_multiple_chunks() {
        let mut body = Vec::new();
        for _ in 0..10 {
            append_limited_image_chunk(&mut body, &vec![0; IMAGE_MAX_BYTES / 10]).unwrap();
        }
        assert!(append_limited_image_chunk(&mut body, &[1]).is_err());
    }
}

async fn anime3rb_browse_filters() -> Result<BrowseFilterOptions, String> {
    Ok(load_browse_filter_options().await?.clone())
}

async fn anime3rb_browse(
    page: u32,
    genre: Option<String>,
    catalog_type: Option<String>,
    sort_value: Option<String>,
    ascending: Option<bool>,
) -> Result<BrowseResult, String> {
    if page == 0 || page > 10_000 { return Err("Invalid catalog page".to_string()); }
    let path = match (genre.as_deref(), catalog_type.as_deref()) {
        (None, None) => CATALOG_PATH.to_string(),
        (genre, catalog_type) => {
            let options = load_browse_filter_options().await?;
            catalog_path_for_filters(options, genre, catalog_type)?
        }
    };
    browse_page(page, &path, sort_value, ascending).await
}

async fn load_browse_filter_options() -> Result<&'static BrowseFilterOptions, String> {
    let cache = BROWSE_FILTER_OPTIONS_CACHE.get_or_init(|| tokio::sync::OnceCell::new());
    cache
        .get_or_try_init(|| async {
            let page = catalog_page(1, CATALOG_PATH).await?;
            let options = parse_catalog_filter_options(&page.html);
            if options.genres.is_empty() || options.types.is_empty() {
                return Err("The provider did not expose catalog filter options".to_string());
            }
            Ok(options)
        })
        .await
}

fn catalog_path_for_filters(
    options: &BrowseFilterOptions,
    genre: Option<&str>,
    catalog_type: Option<&str>,
) -> Result<String, String> {
    match (genre, catalog_type) {
        (Some(_), Some(_)) => {
            Err("The provider does not expose a combined genre and type route".to_string())
        }
        (Some(value), None) => {
            let value = value.trim().to_ascii_lowercase();
            if !options.genres.iter().any(|option| option.value == value) {
                return Err("Unsupported catalog genre".to_string());
            }
            Ok(format!("/genre/{value}"))
        }
        (None, Some(value)) => {
            let value = value.trim().to_ascii_lowercase();
            if !options.types.iter().any(|option| option.value == value) {
                return Err("Unsupported catalog type".to_string());
            }
            Ok(format!("/titles/list/{value}"))
        }
        (None, None) => Ok(CATALOG_PATH.to_string()),
    }
}

fn wire_model(element: &Selection<'_>) -> Option<String> {
    element.attrs().into_iter().find_map(|attribute| {
        let name = attribute.name.local.to_string();
        if name == "wire:model" || name.starts_with("wire:model.") {
            let value = attribute.value.to_string().trim().to_string();
            (!value.is_empty()).then_some(value)
        } else {
            None
        }
    })
}

fn value_at_path<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').filter(|part| !part.is_empty()).try_fold(value, |current, part| {
        current.get(part)
    })
}

fn json_value_string(value: &Value) -> Option<String> {
    match value {
        Value::String(value) => Some(value.clone()),
        Value::Number(value) => Some(value.to_string()),
        Value::Bool(value) => Some(value.to_string()),
        _ => None,
    }
}

fn find_livewire_snapshot(html: &str, model: &str) -> Option<(String, Value)> {
    let document = Document::from(html);
    for element in document.select("*").iter() {
        let Some(raw) = element.attr("wire:snapshot").map(|value| value.to_string()) else {
            continue;
        };
        let Ok(snapshot) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let Some(data) = snapshot.get("data") else {
            continue;
        };
        if value_at_path(data, model).is_some() {
            return Some((raw, snapshot));
        }
    }
    None
}

fn find_livewire_component_snapshot(html: &str, component: &str) -> Option<(String, Value)> {
    let document = Document::from(html);
    for element in document.select("*").iter() {
        let Some(raw) = element.attr("wire:snapshot").map(|value| value.to_string()) else {
            continue;
        };
        let Ok(snapshot) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if snapshot.pointer("/memo/name").and_then(Value::as_str) == Some(component) {
            return Some((raw, snapshot));
        }
    }
    None
}

fn csrf_token(document: &Document) -> Option<String> {
    document
        .select("meta[name='csrf-token']")
        .attr("content")
        .map(|value| value.to_string())
        .filter(|value| !value.trim().is_empty())
}

fn livewire_endpoint(document: &Document) -> Option<String> {
    static ENDPOINT: LazyLock<Regex> = LazyLock::new(|| pattern(r"livewire-[a-z0-9]+/update"));
    document
        .select("script[src]")
        .iter()
        .find_map(|script| {
            let source = script.attr("src")?.to_string();
            ENDPOINT
                .find(&source)
                .map(|matched| matched.as_str().to_string())
        })
        .or_else(|| {
            // Livewire 3 ships the endpoint in a data attribute, not the JS text.
            document.select("script").iter().find_map(|script| {
                script.attrs().into_iter().find_map(|attribute| {
                    ENDPOINT
                        .find(&attribute.value)
                        .map(|matched| matched.as_str().to_string())
                })
            })
        })
        .or_else(|| {
            document.select("script").iter().find_map(|script| {
                ENDPOINT
                    .find(&script.text().to_string())
                    .map(|matched| matched.as_str().to_string())
            })
        })
}

#[cfg(test)]
mod livewire_endpoint_tests {
    use super::*;

    #[test]
    fn reads_the_livewire_update_uri_from_script_attributes() {
        let document = Document::from(
            r#"<html><head><script src="https://anime3rb.com/livewire-daa1cdb1/livewire.min.js" data-update-uri="https://anime3rb.com/livewire-daa1cdb1/update"></script></head></html>"#,
        );
        assert_eq!(
            livewire_endpoint(&document).as_deref(),
            Some("livewire-daa1cdb1/update")
        );
    }
}

impl CatalogSortControls {
    fn direction_value(&self, ascending: bool) -> Value {
        if self.direction_as_text {
            Value::from(if ascending { "asc" } else { "desc" })
        } else {
            Value::Bool(ascending)
        }
    }
}

#[cfg(test)]
mod sort_direction_tests {
    use super::*;

    #[test]
    fn reads_a_direction_kept_as_text() {
        let controls = parse_catalog_sort_controls(
            r#"<div wire:snapshot='{"data":{"sort_by":"addition_date","sort_dir":"desc"},"memo":{"name":"title.index-titles"}}'>
                <select wire:model.live="sort_by"><option value="addition_date">Added</option><option value="rate">Rating</option></select>
                <button type="button" @click="$wire.set('sort_dir', 'asc')">Ascending</button>
            </div>"#,
        )
        .expect("sort controls");
        assert_eq!(controls.sort_property, "sort_by");
        assert_eq!(controls.direction_property.as_deref(), Some("sort_dir"));
        assert_eq!(controls.ascending, Some(false));
        assert_eq!(controls.direction_value(false), Value::from("desc"));
        assert_eq!(controls.direction_value(true), Value::from("asc"));
    }
}

fn supports_catalog_sort_value(controls: &CatalogSortControls, value: &str) -> bool {
    controls.options.iter().any(|option| option.value == value)
}

/// Sort controls are read from semantic bindings; localized headings and wrapper order are irrelevant.
fn parse_catalog_sort_controls(html: &str) -> Option<CatalogSortControls> {
    let document = Document::from(html);
    for select in document.select("select").iter() {
        let Some(sort_property) = wire_model(&select) else {
            continue;
        };

        let mut options = Vec::new();
        let mut selected_sort = None;
        for option in select.select("option").iter() {
            if option.has_attr("disabled") {
                continue;
            }
            let Some(value) = option.attr("value").map(|value| value.to_string()) else {
                continue;
            };
            let label = option.text().to_string().trim().to_string();
            if label.is_empty() {
                continue;
            }
            if option.has_attr("selected") {
                selected_sort = Some(value.clone());
            }
            options.push(BrowseSortOption { value, label });
        }
        if options.is_empty() {
            continue;
        }

        let (snapshot_value, snapshot) = find_livewire_snapshot(html, &sort_property)?;
        let data = snapshot.get("data");
        if selected_sort.is_none() {
            selected_sort = data
                .and_then(|data| value_at_path(data, &sort_property))
                .and_then(json_value_string);
        }

        let mut direction_property = None;
        let mut ascending = None;
        for input in document.select("input[type='checkbox']").iter() {
            let Some(model) = wire_model(&input) else {
                continue;
            };
            let normalized = model.to_ascii_lowercase();
            if !normalized.contains("ascending")
                && !normalized.ends_with(".asc")
                && !normalized.contains("direction")
            {
                continue;
            }
            if let Some(value) = data
                .and_then(|data| value_at_path(data, &model))
                .and_then(Value::as_bool)
            {
                direction_property = Some(model);
                ascending = Some(value);
                break;
            }
        }

        // Anime3rb now has a button that sets "asc" or "desc" instead of a checkbox.
        let mut direction_as_text = false;
        if direction_property.is_none() {
            if let Some((name, value)) = data.and_then(Value::as_object).and_then(|data| {
                data.iter().find_map(|(name, value)| {
                    let value = value.as_str().filter(|value| matches!(*value, "asc" | "desc"))?;
                    name.to_ascii_lowercase().contains("dir").then_some((name, value))
                })
            }) {
                direction_property = Some(name.clone());
                ascending = Some(value == "asc");
                direction_as_text = true;
            }
        }

        return Some(CatalogSortControls {
            sort_property,
            direction_property,
            direction_as_text,
            options,
            selected_sort,
            ascending,
            snapshot: Some(snapshot_value),
        });
    }
    None
}

fn parse_catalog_filter_options(html: &str) -> BrowseFilterOptions {
    const SAFE_GENRE_SLUGS: &[&str] = &[
        "action", "comedy", "fantasy", "adventure", "drama", "romance",
        "school", "sci-fi", "mystery", "historical", "slice-of-life",
    ];
    const SAFE_TYPES: &[&str] = &[
        "tv", "movie", "ova", "ona", "special", "tv-special", "music", "cm", "pv", "other",
    ];

    let document = Document::from(html);
    let mut genres = Vec::new();
    let mut types = Vec::new();
    let mut seen_genres = HashSet::new();
    let mut seen_types = HashSet::new();

    for link in document.select("a[href]").iter() {
        let Some(href) = link.attr("href").map(|value| value.to_string()) else {
            continue;
        };
        let Some(url) = resolve_provider_url(&href) else {
            continue;
        };
        let Some(path_segments) = url.path_segments() else {
            continue;
        };
        let segments: Vec<&str> = path_segments.filter(|segment| !segment.is_empty()).collect();
        let (is_genre, slug) = if segments.len() == 2 && segments[0] == "genre" {
            (true, segments[1])
        } else if segments.len() == 3 && segments[0] == "titles" && segments[1] == "list" {
            (false, segments[2])
        } else {
            continue;
        };
        if (is_genre && !SAFE_GENRE_SLUGS.contains(&slug))
            || (!is_genre && !SAFE_TYPES.contains(&slug))
        {
            continue;
        }

        let value = slug.to_ascii_lowercase();
        let inserted = if is_genre {
            seen_genres.insert(value.clone())
        } else {
            seen_types.insert(value.clone())
        };
        if !inserted {
            continue;
        }

        let mut words = link
            .text()
            .to_string()
            .split_whitespace()
            .map(str::to_string)
            .collect::<Vec<_>>();
        if words.last().is_some_and(|word| {
            !word.is_empty() && word.chars().all(|character| character.is_ascii_digit())
        }) {
            words.pop();
        }
        let label = words.join(" ");
        if label.is_empty() {
            continue;
        }

        let option = BrowseFilterOption { value, label };
        if is_genre {
            genres.push(option);
        } else {
            types.push(option);
        }
    }

    BrowseFilterOptions { genres, types }
}

const CATALOG_PATH: &str = "/titles/list";

/// One loaded page of the catalogue, with what its sort component needs.
struct CatalogPage {
    html: String,
    cookies: Vec<String>,
    xsrf: String,
    controls: Option<CatalogSortControls>,
}

async fn fetch_catalog_page(page: u32, path: &str) -> Result<CatalogPage, String> {
    let response = network::livewire_catalog_page(page, path).await?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }

    let mut cookies = Vec::new();
    let mut xsrf = String::new();
    for value in response.headers().get_all(reqwest::header::SET_COOKIE) {
        let Ok(raw) = value.to_str() else { continue };
        let Some(pair) = raw.split(';').next() else { continue };
        cookies.push(pair.to_string());
        if let Some(token) = pair.strip_prefix("XSRF-TOKEN=") {
            xsrf = urlencoding::decode(token)
                .map(|value| value.into_owned())
                .unwrap_or_else(|_| token.to_string());
        }
    }

    let html = response.text().await.map_err(|error| error.to_string())?;
    let controls = parse_catalog_sort_controls(&html);
    Ok(CatalogPage { html, cookies, xsrf, controls })
}

/// An answer several callers want at the same moment, asked for once.
struct Shared<T>(tokio::sync::Mutex<Option<(Instant, Result<Arc<T>, String>)>>);

impl<T> Shared<T> {
    const fn new() -> Self {
        Self(tokio::sync::Mutex::const_new(None))
    }

    /// The last answer while it is fresh. A failure is only shared with those
    /// who were already waiting for it; the next caller asks again.
    async fn get(
        &self,
        fresh_for: Duration,
        load: impl Future<Output = Result<T, String>>,
    ) -> Result<Arc<T>, String> {
        let asked = Instant::now();
        let mut slot = self.0.lock().await;
        if let Some((answered, answer)) = &*slot {
            if *answered >= asked || (answer.is_ok() && answered.elapsed() < fresh_for) {
                return answer.clone();
            }
        }
        let answer = load.await.map(Arc::new);
        *slot = Some((Instant::now(), answer.clone()));
        answer
    }

    async fn forget(&self) {
        *self.0.lock().await = None;
    }
}

#[cfg(test)]
mod cno_fallback_policy_tests {
    use super::*;

    #[test]
    fn only_enabled_non_cno_provider_searches_use_the_fallback() {
        assert!(should_use_cno_fallback("arabseed", true));
        assert!(should_use_cno_fallback("topcinema", true));
        assert!(!should_use_cno_fallback("arabseed", false));
        assert!(!should_use_cno_fallback(providers::cno::CNO_PROVIDER_ID, true));
    }
}

#[cfg(test)]
mod cno_search_cache_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn concurrent_provider_fallbacks_share_one_cno_search_per_query() {
        let query = "__cno_fallback_dedup_test__";
        let slot = cno_search_slot(query);
        let calls = Arc::new(AtomicUsize::new(0));
        let load = || {
            let calls = Arc::clone(&calls);
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(20)).await;
                Ok(vec![Card {
                    name: "Example Title".to_owned(),
                    url: "https://cno.to/tv/1".to_owned(),
                    image: String::new(),
                    episode: None,
                }])
            }
        };

        let (first, second) = tokio::join!(
            slot.get(CNO_SEARCH_CACHE_TTL, load()),
            slot.get(CNO_SEARCH_CACHE_TTL, load()),
        );
        assert_eq!(first.unwrap().as_ref()[0].name, "Example Title");
        assert_eq!(second.unwrap().as_ref()[0].name, "Example Title");
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let cached = slot
            .get(CNO_SEARCH_CACHE_TTL, async {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok::<_, String>(Vec::new())
            })
            .await
            .unwrap();
        assert_eq!(cached.len(), 1);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn different_search_queries_have_separate_cno_cache_slots() {
        let one = cno_search_slot("__cno_slot_one__");
        let same = cno_search_slot("__cno_slot_one__");
        let other = cno_search_slot("__cno_slot_two__");
        assert!(Arc::ptr_eq(&one, &same));
        assert!(!Arc::ptr_eq(&one, &other));
    }
}

/// Home, its sorted shelves and the list of genres all start from this page
/// and ask for it together: five downloads of it at every start.
static FIRST_CATALOG_PAGE: Shared<CatalogPage> = Shared::new();
const FIRST_CATALOG_PAGE_TTL: Duration = Duration::from_secs(45);

async fn catalog_page(page: u32, path: &str) -> Result<Arc<CatalogPage>, String> {
    let load = fetch_catalog_page(page, path);
    if page == 1 && path == CATALOG_PATH {
        FIRST_CATALOG_PAGE.get(FIRST_CATALOG_PAGE_TTL, load).await
    } else {
        load.await.map(Arc::new)
    }
}

/// Browse uses the provider's paginated route and Livewire sort component.
/// Filters are resolved from provider-backed paths; ordering is never reconstructed locally.
async fn browse_page(
    page: u32,
    path: &str,
    sort_value: Option<String>,
    ascending: Option<bool>,
) -> Result<BrowseResult, String> {
    let loaded = catalog_page(page, path).await?;
    let result = browse_loaded_page(&loaded, page, path, sort_value, ascending).await;
    if result.is_err() {
        // Its session may have ended: the next try starts from a new page.
        FIRST_CATALOG_PAGE.forget().await;
    }
    result
}

async fn browse_loaded_page(
    loaded: &CatalogPage,
    page: u32,
    path: &str,
    sort_value: Option<String>,
    ascending: Option<bool>,
) -> Result<BrowseResult, String> {
    let CatalogPage { html, cookies, xsrf, controls } = loaded;
    let controls = controls.clone();

    if sort_value.is_some() || ascending.is_some() {
        let controls = controls.ok_or_else(|| {
            ProviderError::layout_changed(
                "browse sorting",
                "a Livewire-bound sort select and matching component snapshot",
            ).to_string()
        })?;
        let snapshot = controls.snapshot.clone().ok_or_else(|| {
            ProviderError::layout_changed(
                "browse sorting",
                "a Livewire component snapshot containing sort state",
            ).to_string()
        })?;

        if let Some(value) = sort_value.as_deref() {
            if !supports_catalog_sort_value(&controls, value) {
                return Err("Unsupported catalog sort option.".to_string());
            }
        }
        if ascending.is_some() && controls.direction_property.is_none() {
            return Err(ProviderError::layout_changed(
                "browse sorting",
                "a Livewire sort-direction binding",
            ).to_string());
        }

        let (csrf, endpoint) = {
            let document = Document::from(html.as_str());
            let csrf = csrf_token(&document).ok_or_else(|| {
                ProviderError::layout_changed(
                    "browse sorting",
                    "a meta[name='csrf-token'] value",
                ).to_string()
            })?;
            let endpoint = livewire_endpoint(&document).ok_or_else(|| {
                ProviderError::layout_changed(
                    "browse sorting",
                    "a Livewire update endpoint in a script element",
                ).to_string()
            })?;
            (csrf, endpoint)
        };

        let mut updates = serde_json::Map::new();
        if let Some(value) = sort_value.as_ref() {
            updates.insert(controls.sort_property.clone(), Value::String(value.clone()));
        }
        if let (Some(value), Some(property)) = (ascending, controls.direction_property.as_ref()) {
            updates.insert(property.clone(), controls.direction_value(value));
        }
        let payload = serde_json::json!({
            "_token": csrf,
            "components": [{
                "snapshot": snapshot,
                "updates": updates,
                "calls": [{
                    "path": "",
                    "method": "gotoPage",
                    "params": [page]
                }]
            }]
        });
        let response = network::livewire_update(
            &format!("{path}?page={page}"), &endpoint, &csrf, xsrf, cookies, &payload,
        ).await?;
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status()));
        }
        let body: Value = response.json().await.map_err(|error| error.to_string())?;
        let results_html = body
            .pointer("/components/0/effects/html")
            .and_then(Value::as_str)
            .ok_or_else(|| ProviderError::invalid_payload(
                "browse sorting",
                "components[0].effects.html containing the rendered result markup",
            ).to_string())?;

        return Ok(BrowseResult {
            items: extract_catalog_cards(results_html).map_err(|error| error.to_string())?,
            sort_options: controls.options,
            selected_sort: sort_value.or(controls.selected_sort),
            ascending: ascending.or(controls.ascending),
        });
    }

    browse_result(html, controls).map_err(|error| error.to_string())
}

/// Preserve Home's Vec<Card> loader contract while Browse also returns sorting controls.
async fn browse_home_page(page: u32) -> Result<Vec<Card>, String> {
    let loaded = catalog_page(page, CATALOG_PATH).await?;
    extract_catalog_cards(&loaded.html).map_err(|error| error.to_string())
}

/// What one search needs from Anime3rb's catalogue page: the Livewire
/// endpoint, the search component's snapshot and the session's tokens.
#[derive(Clone)]
struct SearchSession {
    csrf: String,
    xsrf: String,
    cookies: Vec<String>,
    endpoint: String,
    snapshot: String,
}

/// How long a fetched search session is reused. Fetching it is a full page
/// load; doing that for every search (each typing pause in the suggestions)
/// doubled the requests and ran into Anime3rb's HTTP 429 rate limit after a
/// dozen searches. Laravel sessions last far longer than this.
const SEARCH_SESSION_TTL: std::time::Duration = std::time::Duration::from_secs(10 * 60);

fn search_session_slot() -> &'static tokio::sync::Mutex<Option<(std::time::Instant, SearchSession)>> {
    static SLOT: OnceLock<tokio::sync::Mutex<Option<(std::time::Instant, SearchSession)>>> = OnceLock::new();
    SLOT.get_or_init(|| tokio::sync::Mutex::new(None))
}

/// A cached session still inside its lifetime.
fn usable_session(
    cached: &Option<(std::time::Instant, SearchSession)>,
    now: std::time::Instant,
) -> Option<SearchSession> {
    cached
        .as_ref()
        .filter(|(fetched, _)| now.saturating_duration_since(*fetched) < SEARCH_SESSION_TTL)
        .map(|(_, session)| session.clone())
}

/// Whether a failed search on a reused session is worth one retry on a fresh
/// one: an expired token (HTTP 419) or a changed snapshot is; a rate limit or
/// a browser check is not, since another page load only makes those worse.
fn retry_with_fresh_session(error: &str) -> bool {
    !error.contains("429") && !error.contains(network::CHALLENGE_ERROR)
}

async fn fetch_search_session() -> Result<SearchSession, String> {
    let response = network::livewire_page().await?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }

    let mut cookies = Vec::new();
    let mut xsrf = String::new();
    for value in response.headers().get_all(reqwest::header::SET_COOKIE) {
        let Ok(raw) = value.to_str() else { continue };
        let Some(pair) = raw.split(';').next() else { continue };
        cookies.push(pair.to_string());
        if let Some(token) = pair.strip_prefix("XSRF-TOKEN=") {
            xsrf = urlencoding::decode(token)
                .map(|value| value.into_owned())
                .unwrap_or_else(|_| token.to_string());
        }
    }

    let html = response.text().await.map_err(|error| error.to_string())?;
    let (csrf, endpoint) = {
        let document = Document::from(html.as_str());
        let csrf = csrf_token(&document).ok_or_else(|| {
            ProviderError::layout_changed("search", "a meta[name='csrf-token'] value").to_string()
        })?;
        let endpoint = livewire_endpoint(&document).ok_or_else(|| {
            ProviderError::layout_changed(
                "search",
                "a Livewire update endpoint in a script element",
            ).to_string()
        })?;
        (csrf, endpoint)
    };
    let snapshot = find_livewire_component_snapshot(&html, "search")
        .map(|(raw, _)| raw)
        .ok_or_else(|| {
            ProviderError::layout_changed(
                "search",
                "a Livewire component snapshot containing the search state",
            ).to_string()
        })?;
    Ok(SearchSession { csrf, xsrf, cookies, endpoint, snapshot })
}

async fn search_in_session(session: &SearchSession, query: &str) -> Result<Vec<Card>, String> {
    let payload = serde_json::json!({
        "_token": session.csrf,
        "components": [{
            "snapshot": session.snapshot,
            "updates": { "query": query, "ready": true },
            "calls": [{ "path": "", "method": "$refresh", "params": [] }]
        }]
    });
    let result = network::livewire_update("/titles/list", &session.endpoint, &session.csrf, &session.xsrf, &session.cookies, &payload).await?;
    if !result.status().is_success() {
        return Err(format!("HTTP {}", result.status()));
    }
    let body: Value = result.json().await.map_err(|error| error.to_string())?;
    let results_html = body
        .pointer("/components/0/effects/html")
        .and_then(Value::as_str)
        .ok_or_else(|| ProviderError::invalid_payload(
            "search",
            "components[0].effects.html containing the rendered result markup",
        ).to_string())?;
    extract_search_cards(results_html).map_err(|error| error.to_string())
}

/// Search is a Livewire component; its bootstrap and response shape are
/// validated explicitly. The bootstrap is reused across searches.
async fn anime3rb_search(query: String) -> Result<Vec<Card>, String> {
    let slot = search_session_slot();
    let cached = usable_session(&*slot.lock().await, std::time::Instant::now());
    if let Some(session) = cached {
        match search_in_session(&session, &query).await {
            Ok(cards) => return Ok(cards),
            Err(error) if !retry_with_fresh_session(&error) => return Err(error),
            Err(_) => {}
        }
    }
    let session = fetch_search_session().await?;
    *slot.lock().await = Some((std::time::Instant::now(), session.clone()));
    search_in_session(&session, &query).await
}

#[cfg(test)]
mod search_session_tests {
    use super::{retry_with_fresh_session, usable_session, SearchSession, SEARCH_SESSION_TTL};
    use std::time::{Duration, Instant};

    fn session() -> SearchSession {
        SearchSession {
            csrf: "csrf".into(),
            xsrf: "xsrf".into(),
            cookies: vec!["anime3rb_session=abc".into()],
            endpoint: "livewire/update".into(),
            snapshot: "{}".into(),
        }
    }

    #[test]
    fn a_fetched_session_is_reused_until_it_expires() {
        let fetched = Instant::now();
        let cached = Some((fetched, session()));
        assert!(usable_session(&None, fetched).is_none());
        assert_eq!(usable_session(&cached, fetched).map(|session| session.csrf).as_deref(), Some("csrf"));
        assert!(usable_session(&cached, fetched + SEARCH_SESSION_TTL - Duration::from_secs(1)).is_some());
        assert!(usable_session(&cached, fetched + SEARCH_SESSION_TTL).is_none());
    }

    #[test]
    fn only_a_stale_session_earns_a_fresh_page_load() {
        assert!(retry_with_fresh_session("HTTP 419 unknown"));
        assert!(retry_with_fresh_session("Anime3rb provider returned an invalid search payload"));
        assert!(!retry_with_fresh_session("HTTP 429 Too Many Requests"));
        assert!(!retry_with_fresh_session("Cloudflare browser check (HTTP 403 Forbidden)"));
    }
}

/// Read only the provider's explicit similar-anime shelf/// Read only the provider's explicit similar-anime shelf from the current detail page.
/// Missing or changed markup intentionally produces no suggestions instead of guessing.
fn parse_related_anime(html: &str, current_url: &str) -> Vec<Card> {
    // The shelf is the last block on the detail page, so everything after the
    // heading is in scope when the old comment marker is gone; the card limit
    // below keeps unrelated links out.
    let Some((_, after_heading)) = html.split_once("أنميات مشابهة مقترحة") else {
        return Vec::new();
    };
    let section = after_heading
        .split_once("جارٍ تحميل التعليقات")
        .map_or(after_heading, |(before, _)| before);
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        pattern(r#"(?is)<a\b[^>]*\bhref="https://anime3rb\.com/titles/([^"/?#]+)"[^>]*>(.*?)</a>"#)
    });
    static IMAGE: LazyLock<Regex> = LazyLock::new(|| pattern(r#"(?is)<img\b[^>]*\bsrc="([^"]*)""#));
    // Related cards render the title as `<h2 class="title-name">`; older markup
    // used `<h4>`, so accept both.
    static TITLE: LazyLock<Regex> = LazyLock::new(|| pattern(r#"(?is)<h[24]\b[^>]*>(.*?)</h[24]>"#));

    // Compare normalized paths so query strings, trailing slashes, and host aliases
    // cannot make the current title appear as its own recommendation.
    let current_path = reqwest::Url::parse(current_url)
        .ok()
        .map(|parsed| parsed.path().trim_end_matches('/').to_ascii_lowercase())
        .unwrap_or_else(|| current_url.trim_end_matches('/').to_ascii_lowercase());
    let mut seen = HashSet::new();

    LINK
        .captures_iter(section)
        .filter_map(|capture| {
            let slug = capture.get(1)?.as_str();
            let card_html = capture.get(2)?.as_str();
            let image = unescape(IMAGE.captures(card_html)?.get(1)?.as_str())
                .trim()
                .to_string();
            let title_html = TITLE.captures(card_html)?.get(1)?.as_str();
            let title_text = TAG.replace_all(title_html, " ");
            let name = unescape(&title_text).trim().to_string();
            if name.is_empty() || image.is_empty() {
                return None;
            }

            let url = format!("{BASE}/titles/{slug}");
            let key = format!("/titles/{slug}").to_ascii_lowercase();
            if key == current_path || !seen.insert(key) {
                return None;
            }

            Some(Card {
                name,
                url,
                image,
                episode: None,
            })
        })
        .take(8)
        .collect()
}


/// Movies, OVAs and specials publish `Movie`/`CreativeWork` JSON-LD instead of
/// `TVSeries`, so pick the first node that describes the work itself.
fn title_node(nodes: &[Value]) -> Option<Value> {
    let is_work = |node: &Value| matches!(json_type(node), "TVSeries" | "Movie" | "CreativeWork" | "VideoGame");
    nodes
        .iter()
        .find(|node| is_work(node))
        .or_else(|| {
            nodes.iter().find(|node| {
                !matches!(
                    json_type(node),
                    ""
                        | "Organization"
                        | "WebSite"
                        | "ItemPage"
                        | "BreadcrumbList"
                        | "ListItem"
                        | "Person"
                        | "ImageObject"
                        | "SearchAction"
                        | "EntryPoint"
                )
            })
        })
        .cloned()
}

fn parse_positive_number(value: Option<&Value>) -> Option<u32> {
    let value = value?;
    let number = value
        .as_u64()
        .or_else(|| value.as_str().and_then(|text| text.parse::<u64>().ok()))?;
    u32::try_from(number).ok().filter(|number| *number > 0)
}

fn jsonld_items(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(items) => items.iter().collect(),
        Value::Object(_) => vec![value],
        _ => Vec::new(),
    }
}

fn episode_from_jsonld(
    item: &Value,
    media_id: &str,
    season_context: Option<&Value>,
) -> Option<Episode> {
    let number = parse_positive_number(item.get("episodeNumber"))?;
    let part_of_season = item.get("partOfSeason").filter(|value| value.is_object());
    let season = season_context.or(part_of_season);
    let season_number = season
        .and_then(|value| parse_positive_number(value.get("seasonNumber")))
        .or_else(|| parse_positive_number(item.get("seasonNumber")));
    let season_title = season
        .and_then(|value| value.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let season_id = season_number.map(|number| format!("{media_id}:season:{number}"));
    let season_key = season_number.map_or_else(|| "unknown".to_owned(), |value| value.to_string());
    let url = s(item.get("url"));

    Some(Episode {
        id: format!("{media_id}:episode:{season_key}:{number}"),
        number,
        name: s(item.get("name")),
        url,
        season_id,
        season_number,
        season_title,
    })
}

fn episodes_from_jsonld(work: &Value, media_id: &str) -> Vec<Episode> {
    let mut episodes = Vec::new();

    // Schema.org allows one season/episode object or an array. Older pages
    // may also expose a flattened episode list directly on the work node.
    for seasons_key in ["containsSeason", "season"] {
        if let Some(seasons) = work.get(seasons_key) {
            for season in jsonld_items(seasons) {
                if let Some(season_episodes) = season.get("episode").or_else(|| season.get("episodes")) {
                    episodes.extend(
                        jsonld_items(season_episodes)
                            .into_iter()
                            .filter_map(|item| episode_from_jsonld(item, media_id, Some(season))),
                    );
                }
            }
        }
    }

    if let Some(items) = work.get("episode") {
        episodes.extend(
            jsonld_items(items)
                .into_iter()
                .filter_map(|item| episode_from_jsonld(item, media_id, None)),
        );
    }

    // A page can expose an episode in both a season and a flattened list.
    // Keep the season-scoped instance and deduplicate by provider URL.
    let mut seen_urls = HashSet::new();
    let mut seen_ids = HashSet::new();
    episodes.retain(|episode| {
        if episode.url.trim().is_empty() {
            seen_ids.insert(episode.id.clone())
        } else {
            seen_urls.insert(episode.url.clone())
        }
    });
    episodes.sort_by_key(|episode| (episode.season_number.unwrap_or_default(), episode.number));
    episodes
}

fn seasons_from_episodes(media_id: &str, episodes: &[Episode]) -> Vec<Season> {
    let mut grouped: BTreeMap<u32, Vec<Episode>> = BTreeMap::new();
    for episode in episodes {
        if let Some(number) = episode.season_number {
            grouped.entry(number).or_default().push(episode.clone());
        }
    }

    grouped
        .into_iter()
        .map(|(number, mut episodes)| {
            episodes.sort_by_key(|episode| episode.number);
            let title = episodes
                .iter()
                .find_map(|episode| episode.season_title.clone())
                .unwrap_or_else(|| format!("Season {number}"));
            Season {
                id: format!("{media_id}:season:{number}"),
                number,
                title,
                episodes,
            }
        })
        .collect()
}

fn movie_playback_item(
    media_id: &str,
    title: &str,
    episodes: &[Episode],
) -> Option<PlaybackItem> {
    let playable = episodes.iter().find(|episode| !episode.url.trim().is_empty())?;
    Some(PlaybackItem {
        id: format!("{media_id}:movie"),
        work_id: media_id.to_owned(),
        number: playable.number,
        title: title.to_owned(),
        url: playable.url.clone(),
    })
}

fn media_kind_for_page(node: &Value, html: &str) -> MediaKind {
    if json_type(node) == "Movie" {
        return MediaKind::Movie;
    }

    static HEADING: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?is)<h1\b[^>]*>(.*?)</h1>"));
    let heading = HEADING
        .captures(html)
        .and_then(|captures| captures.get(1))
        .map(|value| unescape(&TAG.replace_all(value.as_str(), " ")).to_lowercase())
        .unwrap_or_default();

    if heading.contains("فيلم") || heading.contains("فلم") {
        MediaKind::Movie
    } else if heading.contains("مسلسل") || heading.contains("series") {
        MediaKind::Series
    } else {
        MediaKind::Anime
    }
}

fn media_kind_from_page(html: &str) -> MediaKind {
    let node = title_node(&ld_nodes(html)).unwrap_or(Value::Null);
    media_kind_for_page(&node, html)
}

fn parse_episode_links(html: &str, media_id: &str) -> Vec<Episode> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        pattern(
            r#"(?is)<a\b[^>]*\bhref="https://(?:www\.)?anime3rb\.com/episode/([^"/?#]+)/([0-9]+)"[^>]*>(.*?)</a>"#,
        )
    });
    static SUBTITLE: LazyLock<Regex> =
        LazyLock::new(|| pattern(r#"(?is)<p\b[^>]*\btext-sm\b[^>]*>(.*?)</p>"#));

    let mut seen_urls = HashSet::new();
    let mut episodes: Vec<Episode> = LINK
        .captures_iter(html)
        .filter_map(|capture| {
            let number: u32 = capture.get(2)?.as_str().parse().ok()?;
            if number == 0 {
                return None;
            }
            let url = format!("{BASE}/episode/{}/{}", &capture[1], number);
            if !seen_urls.insert(url.clone()) {
                return None;
            }
            let subtitle = SUBTITLE
                .captures(capture.get(3)?.as_str())
                .map(|inner| {
                    let text = TAG.replace_all(inner.get(1).map_or("", |m| m.as_str()), " ");
                    unescape(&text).split_whitespace().collect::<Vec<_>>().join(" ")
                })
                .unwrap_or_default();
            Some(Episode {
                id: format!("{media_id}:episode:unknown:{number}"),
                number,
                // Provider subtitles are Arabic; the English-only interface
                // keeps a subtitle only when it is already Latin text.
                name: if subtitle.is_empty() || english::has_arabic(&subtitle) {
                    format!("Episode {number}")
                } else {
                    format!("Episode {number} - {subtitle}")
                },
                url,
                season_id: None,
                season_number: None,
                season_title: None,
            })
        })
        .collect();
    episodes.sort_by_key(|episode| episode.number);
    episodes
}

/// Convert Anime3rb's provider page into an explicit media detail response.
fn parse_anime_page(url: &str, html: &str) -> Result<Anime, String> {
    let parsed = reqwest::Url::parse(url).map_err(|error| error.to_string())?;
    if !valid_anime3rb_url(&parsed, "/titles/") {
        return Err("Unsupported anime page URL".to_string());
    }
    let node = title_node(&ld_nodes(html)).ok_or_else(|| "No media data on this page".to_string())?;
    let slug = anime3rb_title_slug(url)?;
    let media_id = format!("{ANIME3RB_PROVIDER_ID}:{slug}");
    let kind = media_kind_for_page(&node, html);
    let name = s(node.get("name"));
    let image = image_url(node.get("image"));
    let description = s(node.get("description"));
    let raw_genres: Vec<String> = node.get("genre").and_then(Value::as_array)
        .map(|items| items.iter().map(|genre| s(Some(genre))).collect())
        .unwrap_or_default();
    // Genres arrive with Arabic labels; the page's /genre/<slug> links give
    // their English names.
    let genres = english::english_genres(raw_genres, &english::genre_slugs_by_label(html));

    let mut episodes = episodes_from_jsonld(&node, &media_id);
    if episodes.is_empty() {
        episodes = parse_episode_links(html, &media_id);
    }

    let playback_item = if kind == MediaKind::Movie {
        movie_playback_item(&media_id, &name, &episodes)
    } else {
        None
    };
    let seasons = if kind == MediaKind::Movie {
        Vec::new()
    } else {
        seasons_from_episodes(&media_id, &episodes)
    };
    if kind == MediaKind::Movie {
        episodes.clear();
    }

    let work = MediaWork {
        id: media_id,
        provider: ANIME3RB_PROVIDER_ID.to_owned(),
        kind,
        title: name.clone(),
        url: url.to_owned(),
        image,
        description,
        genres,
    };
    let related = parse_related_anime(html, url);

    Ok(Anime {
        work,
        name,
        episodes,
        seasons,
        playback_item,
        related,
    })
}

fn media_work_from_detail(detail: &Anime, kind: MediaKind) -> Result<MediaWork, String> {
    let mut work = detail.work.clone();
    work.kind = kind;
    Ok(work)
}

fn playback_items_from_detail(work: &MediaWork, detail: &Anime) -> Vec<PlaybackItem> {
    if work.kind == MediaKind::Movie {
        return detail.playback_item.clone().into_iter().collect();
    }
    detail.episodes.iter().map(|episode| PlaybackItem {
        id: episode.id.clone(),
        work_id: work.id.clone(),
        number: episode.number,
        title: episode.name.clone(),
        url: episode.url.clone(),
    }).collect()
}

fn playback_offers_from_sources(sources: Vec<Source>) -> Vec<PlaybackOffer> {
    sources.into_iter().filter(|source| !source.premium).map(|source| {
        let server = reqwest::Url::parse(&source.src).ok()
            .and_then(|url| url.host_str().map(str::to_owned));
        let embed = matches!(&source.target, PlaybackTarget::Embed { .. });
        PlaybackOffer {
            label: source.label,
            resolution: source.res,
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
    }).collect()
}

async fn anime3rb_anime(url: String) -> Result<Anime, String> {
    let html = get(&url).await?;
    parse_anime_page(&url, &html)
}

async fn anime3rb_filler_classifications(
    anime_url: String,
    anime_name: String,
) -> Result<HashMap<u32, FillerInfo>, String> {
    Ok(anime_filler_classifications(&anime_url, &anime_name).await)
}

/// True when the player page failed because the server is down or unreachable,
/// not because it refused this client (a 4xx the browser capture can pass).
fn player_page_outage(error: &str) -> bool {
    if error.starts_with(network::CHALLENGE_ERROR) {
        return false;
    }
    match error.strip_prefix("HTTP ") {
        Some(status) => {
            let code = status.split_whitespace().next().unwrap_or("");
            !(code.starts_with('4') && code != "408" && code != "429")
        }
        None => true,
    }
}

async fn anime3rb_episode(app: AppHandle, url: String) -> Result<EpisodeData, String> {
    if !valid_anime3rb_episode_url(&url) { return Err("Unsupported episode page URL".to_string()); }
    let html = match get(&url).await {
        Ok(html) => unescape(&html),
        Err(error) if error.starts_with(network::CHALLENGE_ERROR) => {
            return Err("Anime3rb is showing a browser check right now. Try again in a few minutes, or pick another provider.".to_string());
        }
        Err(error) => return Err(error),
    };
    let player_url = extract_episode_player_url(&html).ok_or_else(|| "This episode has no player".to_string())?;
    // A refused page (Cloudflare challenge) still goes to the browser capture,
    // which can pass it. An outage used to be swallowed the same way, so the
    // user waited for a slow capture and got a vague error at the end.
    let page = match network::get_with_referer(&player_url, &url).await {
        Ok(page) => page,
        Err(error) if player_page_outage(&error) => {
            return Err(format!(
                "The video server (vid3rb) is not responding right now ({error}). Try again in a few minutes, or pick another provider."
            ));
        }
        Err(_) => String::new(),
    };
    let parsed = match extract_video_sources_from_page(&page) {
        Some(sources) => sources,
        None => capture::browser_sources(&app, &player_url, valid_vid3rb_player_url, parse_video_sources).await?,
    };
    let thumbnails = thumbnail_data(&page);
    let transcript = parsed.iter().find_map(|source| source.transcript.clone());
    Ok(EpisodeData {
        sources: parsed,
        poster: thumbnails.poster,
        thumbs: thumbnails.thumbs,
        thumbnail_page: player_url,
        transcript,
    })
}

// The adapter is the only entry point to Anime3rb network requests and parsers.
impl ProviderAdapter for Anime3rbAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: ANIME3RB_PROVIDER_ID.to_owned(),
            name: "Anime3rb".to_owned(),
            capabilities: crate::providers::Capabilities::anime3rb(),
        }
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(anime3rb_home())
    }

    fn browse_filters(&self) -> AdapterFuture<'_, BrowseFilterOptions> {
        Box::pin(anime3rb_browse_filters())
    }

    fn browse(
        &self,
        page: u32,
        genre: Option<String>,
        catalog_type: Option<String>,
        sort_value: Option<String>,
        ascending: Option<bool>,
    ) -> AdapterFuture<'_, BrowseResult> {
        Box::pin(anime3rb_browse(page, genre, catalog_type, sort_value, ascending))
    }

    fn search(&self, query: String) -> AdapterFuture<'_, Vec<Card>> {
        Box::pin(anime3rb_search(query))
    }

    fn anime(&self, url: String) -> AdapterFuture<'_, Anime> {
        Box::pin(anime3rb_anime(url))
    }

    fn episode(&self, app: AppHandle, url: String) -> AdapterFuture<'_, EpisodeData> {
        Box::pin(anime3rb_episode(app, url))
    }

    fn episode_catalog_thumbnail(
        &self,
        anime_url: String,
        anime_name: String,
        episode_number: u32,
    ) -> AdapterFuture<'_, String> {
        Box::pin(anime3rb_episode_catalog_thumbnail(anime_url, anime_name, episode_number))
    }

    fn thumbnail_info(&self, url: String) -> AdapterFuture<'_, ThumbnailData> {
        Box::pin(anime3rb_thumbnail_info(url))
    }

    fn thumbnail_vtt(&self, url: String) -> AdapterFuture<'_, String> {
        Box::pin(anime3rb_thumbnail_vtt(url))
    }
    
    fn subtitle_track(&self, url: String, format: String) -> AdapterFuture<'_, String> {
        Box::pin(anime3rb_subtitle_track(url, format))
    }

    fn image(&self, url: String) -> AdapterFuture<'_, ImageData> {
        Box::pin(fetch_anime3rb_image(url))
    }

    fn anime_metadata(
        &self,
        anime_url: String,
        anime_name: String,
    ) -> AdapterFuture<'_, Option<AnimeMetadata>> {
        Box::pin(anime3rb_anime_metadata(anime_url, anime_name))
    }

    fn anime_schedule(
        &self,
        anime_url: String,
        anime_name: String,
        today: String,
    ) -> AdapterFuture<'_, AnimeSchedule> {
        Box::pin(anime3rb_anime_schedule(anime_url, anime_name, today))
    }

    fn filler_classifications(
        &self,
        anime_url: String,
        anime_name: String,
    ) -> AdapterFuture<'_, HashMap<u32, FillerInfo>> {
        Box::pin(anime3rb_filler_classifications(anime_url, anime_name))
    }

    fn work(&self, url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async move {
            let html = get(&url).await?;
            let detail = parse_anime_page(&url, &html)?;
            let work = media_work_from_detail(&detail, detail.work.kind)?;
            Ok(Some(work))
        })
    }

    fn playback_items(&self, work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async move {
            let detail = anime3rb_anime(work.url.clone()).await?;
            Ok(Some(playback_items_from_detail(&work, &detail)))
        })
    }

    fn playback_offers(
        &self,
        app: AppHandle,
        item: PlaybackItem,
    ) -> AdapterFuture<'_, Option<Vec<PlaybackOffer>>> {
        Box::pin(async move {
            let playback = anime3rb_episode(app, item.url).await?;
            Ok(Some(playback_offers_from_sources(playback.sources)))
        })
    }
}

// Public Tauri commands are provider-neutral dispatchers. They do not inspect
// provider URLs, build provider requests, or invoke provider-specific parsers.
#[tauri::command]
pub async fn home(provider: Option<String>) -> Result<Home, String> {
    let home = providers::resolve(provider.as_deref())?.home().await?;
    if home.warnings.is_empty() && !home.rails.is_empty() {
        CatalogRequest::Home { provider }.keep(&home);
    }
    Ok(home)
}

#[tauri::command]
pub async fn browse_filters(provider: Option<String>) -> Result<BrowseFilterOptions, String> {
    let options = providers::resolve(provider.as_deref())?.browse_filters().await?;
    if !options.genres.is_empty() || !options.types.is_empty() {
        CatalogRequest::BrowseFilters { provider }.keep(&options);
    }
    Ok(options)
}

/// What Home asks for, as its answer is kept under. The fields are those of
/// the commands, without a page: only the first page is kept.
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CatalogRequest {
    Home {
        provider: Option<String>,
    },
    BrowseFilters {
        provider: Option<String>,
    },
    Browse {
        provider: Option<String>,
        genre: Option<String>,
        catalog_type: Option<String>,
        sort_value: Option<String>,
        ascending: Option<bool>,
    },
}

/// Older than this, Home waits for the provider as on the first start.
const KEPT_CATALOG_MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);

impl CatalogRequest {
    /// Another version of the app may shape its answers differently.
    fn key(&self) -> Option<String> {
        let request = serde_json::to_string(self).ok()?;
        Some(format!("{}:{request}", env!("CARGO_PKG_VERSION")))
    }

    fn keep(&self, answer: &impl Serialize) {
        if let (Some(key), Ok(body)) = (self.key(), serde_json::to_vec(answer)) {
            disk_cache::CATALOG.put(&key, body);
        }
    }

    async fn kept(&self) -> Option<disk_cache::Kept> {
        let kept = disk_cache::CATALOG.get(&self.key()?, KEPT_CATALOG_MAX_AGE).await?;
        serde_json::from_slice::<serde::de::IgnoredAny>(&kept.body).is_ok().then_some(kept)
    }
}

/// A list of `{ age, value }` (the age in milliseconds) or null. The answers
/// are JSON already, so they go to the page as they are.
fn kept_answers_json(answers: &[Option<disk_cache::Kept>]) -> String {
    let answers: Vec<String> = answers
        .iter()
        .map(|kept| match kept {
            Some(kept) => format!(
                r#"{{"age":{},"value":{}}}"#,
                kept.age.as_millis(),
                String::from_utf8_lossy(&kept.body)
            ),
            None => "null".to_owned(),
        })
        .collect();
    format!("[{}]", answers.join(","))
}

/// What Home showed last time, for the moment before the provider answers.
#[tauri::command]
pub async fn kept_catalog(requests: Vec<CatalogRequest>) -> tauri::ipc::Response {
    let mut answers = Vec::new();
    for request in requests.iter().take(32) {
        answers.push(request.kept().await);
    }
    tauri::ipc::Response::new(kept_answers_json(&answers))
}

#[tauri::command]
pub async fn browse(
    provider: Option<String>,
    page: u32,
    genre: Option<String>,
    catalog_type: Option<String>,
    sort_value: Option<String>,
    ascending: Option<bool>,
) -> Result<BrowseResult, String> {
    let adapter = providers::resolve(provider.as_deref())?;
    let result = adapter
        .browse(page, genre.clone(), catalog_type.clone(), sort_value.clone(), ascending)
        .await?;
    if page == 1 && !result.items.is_empty() {
        CatalogRequest::Browse { provider, genre, catalog_type, sort_value, ascending }.keep(&result);
    }
    Ok(result)
}

/// Searches one provider. An Arabic query that finds nothing is tried again
/// with other spellings (أ/ا, ة/ه, ى/ي), then, when enabled in Settings, with
/// the English title CNo's catalogue gives for it.
#[tauri::command]
pub async fn search(
    query: String,
    provider: Option<String>,
    cno_fallback_enabled: Option<bool>,
) -> Result<Vec<Card>, String> {
    let query = search_query::clean(&query);
    let mut results = search_unranked(
        provider.as_deref(),
        query.clone(),
        cno_fallback_enabled.unwrap_or(true),
    )
    .await?;
    search_query::rank_results(&query, &mut results);
    Ok(results)
}

const CNO_SEARCH_CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const CNO_SEARCH_CACHE_MAX_ENTRIES: usize = 128;
static CNO_SEARCH_CACHE: OnceLock<Mutex<HashMap<String, Arc<Shared<Vec<Card>>>>>> = OnceLock::new();

fn cno_search_slot(query: &str) -> Arc<Shared<Vec<Card>>> {
    let cache = CNO_SEARCH_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut cache = cache.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if cache.len() >= CNO_SEARCH_CACHE_MAX_ENTRIES && !cache.contains_key(query) {
        cache.clear();
    }
    Arc::clone(cache.entry(query.to_owned()).or_insert_with(|| Arc::new(Shared::new())))
}

async fn fetch_cno_titles_uncached(query: &str) -> Result<Vec<Card>, String> {
    let adapter = providers::resolve(Some(providers::cno::CNO_PROVIDER_ID))?;
    let results = adapter.search(query.to_owned()).await?;
    if !results.is_empty() || !english::has_arabic(query) {
        return Ok(results);
    }
    for variant in search_query::arabic_spelling_variants(query) {
        if let Ok(found) = adapter.search(variant).await {
            if !found.is_empty() {
                return Ok(found);
            }
        }
    }
    Ok(results)
}

async fn cno_search_titles(query: &str) -> Result<Arc<Vec<Card>>, String> {
    let slot = cno_search_slot(query);
    slot.get(CNO_SEARCH_CACHE_TTL, fetch_cno_titles_uncached(query))
        .await
}

fn should_use_cno_fallback(provider_id: &str, enabled: bool) -> bool {
    enabled && provider_id != providers::cno::CNO_PROVIDER_ID
}

async fn search_unranked(
    provider: Option<&str>,
    query: String,
    cno_fallback_enabled: bool,
) -> Result<Vec<Card>, String> {
    let adapter = providers::resolve(provider)?;
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let provider_id = adapter.entry().id;
    if provider_id == providers::cno::CNO_PROVIDER_ID && cno_fallback_enabled {
        return cno_search_titles(&query)
            .await
            .map(|titles| titles.as_ref().clone());
    }
    let results = adapter.search(query.clone()).await?;
    if !results.is_empty() || !english::has_arabic(&query) {
        return Ok(results);
    }
    for variant in search_query::arabic_spelling_variants(&query) {
        if let Ok(found) = adapter.search(variant).await {
            if !found.is_empty() {
                return Ok(found);
            }
        }
    }
    if !should_use_cno_fallback(&provider_id, cno_fallback_enabled) {
        return Ok(results);
    }
    // Several providers may need the same English title for this query. Share
    // one CNo request and its successful answer across all of them.
    let Ok(titles) = cno_search_titles(&query).await else {
        return Ok(results);
    };
    let mut seen_titles = HashSet::new();
    let mut seen_urls = HashSet::new();
    let mut merged = Vec::new();
    for title in titles.iter().map(|card| search_query::plain_latin(&card.name)) {
        if english::has_arabic(&title) || !seen_titles.insert(title.to_lowercase()) {
            continue;
        }
        if seen_titles.len() > 2 {
            break;
        }
        if let Ok(found) = adapter.search(title.clone()).await {
            merged.extend(found.into_iter().filter(|card| {
                search_query::matches_title(&title, &card.name) && seen_urls.insert(card.url.clone())
            }));
        }
    }
    Ok(merged)
}

#[tauri::command]
pub async fn anime(url: String, provider: Option<String>) -> Result<Anime, String> {
    let mut anime = providers::resolve(provider.as_deref())?.anime(url).await?;
    english::localize_anime(&mut anime);
    Ok(anime)
}

#[tauri::command]
pub async fn episode(
    app: AppHandle,
    url: String,
    provider: Option<String>,
) -> Result<EpisodeData, String> {
    let mut data = providers::resolve(provider.as_deref())?.episode(app, url).await?;
    english::localize_sources(&mut data.sources);
    Ok(data)
}

#[tauri::command]
pub async fn thumbnail_info(
    url: String,
    provider: Option<String>,
) -> Result<ThumbnailData, String> {
    providers::resolve(provider.as_deref())?.thumbnail_info(url).await
}

#[tauri::command]
pub async fn thumbnail_vtt(url: String, provider: Option<String>) -> Result<String, String> {
    providers::resolve(provider.as_deref())?.thumbnail_vtt(url).await
}

#[tauri::command]
pub async fn subtitle_track(
    url: String,
    format: String,
    provider: Option<String>,
) -> Result<String, String> {
    providers::resolve(provider.as_deref())?.subtitle_track(url, format).await
}

/// The same poster as text, for a profile picture.
#[tauri::command]
pub async fn image(url: String, provider: Option<String>) -> Result<String, String> {
    let framed = framed_image(&url, provider.as_deref()).await?;
    framed_data_url(&framed).ok_or_else(|| "The image could not be read".to_owned())
}

#[tauri::command]
pub async fn episode_catalog_thumbnail(
    anime_url: String,
    anime_name: String,
    episode_number: u32,
    provider: Option<String>,
) -> Result<String, String> {
    let adapter = providers::resolve(provider.as_deref())?;
    if !adapter.entry().capabilities.supports(Capability::Anime) {
        return Ok(String::new());
    }
    adapter.episode_catalog_thumbnail(anime_url, anime_name, episode_number).await
}

#[tauri::command]
pub async fn anime_metadata(
    anime_url: String,
    anime_name: String,
    provider: Option<String>,
) -> Result<Option<AnimeMetadata>, String> {
    let adapter = providers::resolve(provider.as_deref())?;
    if !adapter.entry().capabilities.supports(Capability::Anime) {
        return Ok(None);
    }
    adapter.anime_metadata(anime_url, anime_name).await
}

#[tauri::command]
pub async fn anime_schedule(
    anime_url: String,
    anime_name: String,
    today: String,
    provider: Option<String>,
) -> Result<AnimeSchedule, String> {
    let adapter = providers::resolve(provider.as_deref())?;
    if !adapter.entry().capabilities.supports(Capability::Anime) {
        return Ok(AnimeSchedule { matched: false, provider_url: None, episodes: Vec::new() });
    }
    adapter.anime_schedule(anime_url, anime_name, today).await
}

#[tauri::command]
pub async fn filler_classifications(
    anime_url: String,
    anime_name: String,
    provider: Option<String>,
) -> Result<HashMap<u32, FillerInfo>, String> {
    let adapter = providers::resolve(provider.as_deref())?;
    if !adapter.entry().capabilities.supports(Capability::Anime) {
        return Ok(HashMap::new());
    }
    adapter.filler_classifications(anime_url, anime_name).await
}

#[cfg(test)]
mod explicit_media_model_tests {
    use super::{
        episodes_from_jsonld, media_kind_for_page, movie_playback_item, parse_anime_page,
        seasons_from_episodes, Anime, Episode,
    };
    use crate::providers::{MediaKind, MediaWork, PlaybackItem};
    use serde_json::json;

    #[test]
    fn flat_episode_lists_keep_stable_ids_without_inventing_seasons() {
        let media_id = "anime3rb:flat-series";
        let work = json!({
            "@type": "TVSeries",
            "episode": [{
                "episodeNumber": 3,
                "name": "Episode 3",
                "url": "https://anime3rb.com/episode/flat-series/3"
            }]
        });

        let episodes = episodes_from_jsonld(&work, media_id);

        assert_eq!(episodes.len(), 1);
        assert_eq!(episodes[0].id, "anime3rb:flat-series:episode:unknown:3");
        assert_eq!(episodes[0].season_id, None);
        assert_eq!(seasons_from_episodes(media_id, &episodes).len(), 0);
    }

    #[test]
    fn accepts_single_season_and_episode_objects() {
        let media_id = "anime3rb:series-title";
        let work = json!({
            "@type": "TVSeries",
            "containsSeason": {
                "@type": "TVSeason",
                "seasonNumber": 2,
                "name": "Season Two",
                "episode": {
                    "@type": "TVEpisode",
                    "episodeNumber": 1,
                    "name": "Episode 1",
                    "url": "https://anime3rb.com/episode/series-title/2-1"
                }
            }
        });
        let episodes = episodes_from_jsonld(&work, media_id);
        let seasons = seasons_from_episodes(media_id, &episodes);
        assert_eq!(episodes.len(), 1);
        assert_eq!(episodes[0].season_number, Some(2));
        assert_eq!(seasons.len(), 1);
        assert_eq!(seasons[0].title, "Season Two");
    }

    #[test]
    fn keeps_repeated_episode_numbers_separate_across_seasons() {
        let media_id = "anime3rb:series-title";
        let work = json!({
            "@type": "TVSeries",
            "containsSeason": [
                {
                    "@type": "TVSeason",
                    "seasonNumber": 1,
                    "episode": [{
                        "episodeNumber": 1,
                        "name": "Season 1 episode 1",
                        "url": "https://anime3rb.com/episode/series-title/season-1-1"
                    }]
                },
                {
                    "@type": "TVSeason",
                    "seasonNumber": 2,
                    "episode": [{
                        "episodeNumber": 1,
                        "name": "Season 2 episode 1",
                        "url": "https://anime3rb.com/episode/series-title/season-2-1"
                    }]
                }
            ]
        });
        let episodes = episodes_from_jsonld(&work, media_id);
        let seasons = seasons_from_episodes(media_id, &episodes);
        assert_eq!(episodes.len(), 2);
        assert_ne!(episodes[0].id, episodes[1].id);
        assert_eq!(seasons.len(), 2);
        assert_eq!(seasons[0].episodes[0].number, seasons[1].episodes[0].number);
    }

    #[test]
    fn deduplicates_flattened_and_nested_episode_records_by_url() {
        let media_id = "anime3rb:series-title";
        let url = "https://anime3rb.com/episode/series-title/1";
        let work = json!({
            "@type": "TVSeries",
            "containsSeason": [{
                "seasonNumber": 1,
                "name": "Season 1",
                "episode": [{
                    "episodeNumber": 1,
                    "name": "Episode 1",
                    "url": url
                }]
            }],
            "episode": [{
                "episodeNumber": 1,
                "name": "Episode 1",
                "url": url
            }]
        });
        let episodes = episodes_from_jsonld(&work, media_id);
        assert_eq!(episodes.len(), 1);
        assert_eq!(episodes[0].season_number, Some(1));
    }

    #[test]
    fn movie_details_return_a_playback_item_without_exposing_an_episode() {
        let html = r#"
            <script type="application/ld+json">
            {"@type":"Movie","name":"Example Movie","image":"https://images.example/movie.webp",
             "description":"A movie.","genre":["Action"]}
            </script>
            <h1>فيلم Example Movie</h1>
            <a href="https://anime3rb.com/episode/example-movie/1">
              <div class="video-data"><p class="text-sm">الفيلم كامل</p></div>
            </a>
        "#;
        let detail = parse_anime_page(
            "https://anime3rb.com/titles/example-movie",
            html,
        ).unwrap();
        assert_eq!(detail.work.kind, MediaKind::Movie);
        assert_eq!(detail.work.id, "anime3rb:example-movie");
        assert!(detail.episodes.is_empty());
        let playback = detail.playback_item.as_ref().unwrap();
        assert_eq!(playback.id, "anime3rb:example-movie:movie");
        assert_eq!(playback.work_id, detail.work.id);
        assert_eq!(playback.title, "Example Movie");
        assert_eq!(
            playback.url,
            "https://anime3rb.com/episode/example-movie/1"
        );
    }

    #[test]
    fn detail_serialization_uses_the_shared_camel_case_contract() {
        let response = Anime {
            work: MediaWork {
                id: "anime3rb:movie-title".to_owned(),
                provider: "anime3rb".to_owned(),
                kind: MediaKind::Movie,
                title: "Movie title".to_owned(),
                url: "https://anime3rb.com/titles/movie-title".to_owned(),
                image: String::new(),
                description: String::new(),
                genres: Vec::new(),
            },
            name: "Movie title".to_owned(),
            episodes: Vec::new(),
            seasons: Vec::new(),
            playback_item: Some(PlaybackItem {
                id: "anime3rb:movie-title:movie".to_owned(),
                work_id: "anime3rb:movie-title".to_owned(),
                number: 1,
                title: "Movie title".to_owned(),
                url: "https://anime3rb.com/episode/movie-title/1".to_owned(),
            }),
            related: Vec::new(),
        };
        let value = serde_json::to_value(response).unwrap();
        assert_eq!(value["id"], "anime3rb:movie-title");
        assert_eq!(value["provider"], "anime3rb");
        assert_eq!(value["kind"], "movie");
        assert_eq!(value["playbackItem"]["workId"], "anime3rb:movie-title");
        assert!(value.get("playback_item").is_none());
        assert_eq!(value["episodes"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn classifies_movie_series_and_anime_pages() {
        assert_eq!(
            media_kind_for_page(&json!({"@type":"Movie"}), "<h1>Movie</h1>"),
            MediaKind::Movie
        );
        assert_eq!(
            media_kind_for_page(&json!({"@type":"TVSeries"}), "<h1>هذا مسلسل</h1>"),
            MediaKind::Series
        );
        assert_eq!(
            media_kind_for_page(&json!({"@type":"TVSeries"}), "<h1>أنمي</h1>"),
            MediaKind::Anime
        );
    }

    #[test]
    fn movie_playback_item_requires_a_non_empty_playable_url() {
        let media_id = "anime3rb:movie-title";
        let empty_episode = Episode {
            id: format!("{media_id}:episode:unknown:1"),
            number: 1,
            name: "Movie".to_owned(),
            url: String::new(),
            season_id: None,
            season_number: None,
            season_title: None,
        };
        assert!(movie_playback_item(media_id, "Movie", &[empty_episode]).is_none());
    }
}

// WebView and loopback source capture is isolated in capture.rs.

#[cfg(test)]
mod detail_page_tests {
    use super::{parse_episode_links, parse_related_anime, title_node};
    use serde_json::json;

    #[test]
    fn movie_pages_pick_the_movie_node() {
        let nodes = vec![
            json!({"@type": "Organization", "name": "Anime3rb"}),
            json!({"@type": "ItemPage", "name": "x"}),
            json!({"@type": "Movie", "name": "Meitantei Conan Movie 29"}),
        ];
        assert_eq!(
            title_node(&nodes).and_then(|node| node["name"].as_str().map(str::to_string)),
            Some("Meitantei Conan Movie 29".to_string())
        );
    }

    #[test]
    fn movie_pages_fall_back_to_their_episode_links() {
        let html = r#"
            <a  href="https://anime3rb.com/episode/meitantei-conan-movie-29/1" class="btn">
                <img src="https://images.anime3rb.com/564105/155583.jpg" alt="poster" />
                <div class="video-data">
                    <div><span>الحلقة 1</span></div>
                    <p class="font-light text-sm">الفيلم كامل</p>
                </div>
            </a>
        "#;
        let episodes = parse_episode_links(html, "anime3rb:meitantei-conan-movie-29");
        assert_eq!(episodes.len(), 1);
        assert_eq!(episodes[0].id, "anime3rb:meitantei-conan-movie-29:episode:unknown:1");
        assert_eq!(episodes[0].number, 1);
        assert_eq!(episodes[0].name, "Episode 1");
        assert_eq!(
            episodes[0].url,
            "https://anime3rb.com/episode/meitantei-conan-movie-29/1"
        );
    }

    #[test]
    fn related_cards_use_the_title_name_heading() {
        let html = r#"
            <h3>أنميات مشابهة مقترحة</h3>
            <div class="title-card">
                <a href="https://anime3rb.com/titles/meitantei-conan" class="btn btn-plain">
                    <img src="https://images.anime3rb.com/489420/164e88429edbd3.jpg" alt="poster" />
                    <h2 class="title-name" dir="ltr">Meitantei Conan</h2>
                </a>
            </div>
        "#;
        let related = parse_related_anime(html, "https://anime3rb.com/titles/current-title");
        assert_eq!(related.len(), 1);
        assert_eq!(related[0].name, "Meitantei Conan");
        assert_eq!(related[0].url, "https://anime3rb.com/titles/meitantei-conan");
    }
}

#[cfg(test)]
mod home_catalog_loading_tests {
    use super::{build_home, merge_home_catalog_pages, load_home_catalog_pages, Card};
    use std::sync::Arc;
    use std::time::Duration;

    fn card(number: u32) -> Card {
        Card {
            name: format!("Title {number}"),
            url: format!("https://anime3rb.com/titles/title-{number}"),
            image: String::new(),
            episode: None,
        }
    }

    #[tokio::test]
    async fn requests_all_three_pages_concurrently_and_preserves_page_order() {
        let barrier = Arc::new(tokio::sync::Barrier::new(3));
        let catalog = tokio::time::timeout(
            Duration::from_secs(2),
            load_home_catalog_pages(|page| {
                let barrier = Arc::clone(&barrier);
                async move {
                    barrier.wait().await;
                    Ok(vec![card(page)])
                }
            }),
        )
        .await
        .expect("all three independent page requests should run concurrently");

        assert_eq!(
            catalog.titles.iter().map(|item| item.name.as_str()).collect::<Vec<_>>(),
            vec!["Title 1", "Title 2", "Title 3"]
        );
        assert!(catalog.warnings.is_empty());
        assert_eq!(catalog.failed_pages, 0);
    }

    #[test]
    fn preserves_successful_pages_when_one_page_fails() {
        let catalog = merge_home_catalog_pages(vec![
            (1, Ok(vec![card(1)])),
            (2, Err("upstream unavailable".into())),
            (3, Ok(vec![card(3)])),
        ]);

        assert_eq!(
            catalog.titles.iter().map(|item| item.name.as_str()).collect::<Vec<_>>(),
            vec!["Title 1", "Title 3"]
        );
        assert_eq!(catalog.warnings, vec!["Catalog page 2 could not be loaded."]);
        assert_eq!(catalog.failed_pages, 1);
    }

    #[test]
    fn reports_multiple_page_failures_without_discarding_successes() {
        let catalog = merge_home_catalog_pages(vec![
            (1, Err("timeout".into())),
            (2, Ok(vec![card(2)])),
            (3, Err("server error".into())),
        ]);

        assert_eq!(catalog.titles.len(), 1);
        assert_eq!(catalog.titles[0].name, "Title 2");
        assert_eq!(
            catalog.warnings,
            vec![
                "Catalog page 1 could not be loaded.",
                "Catalog page 3 could not be loaded."
            ]
        );
        assert_eq!(catalog.failed_pages, 2);
    }

    #[test]
    fn treats_successful_empty_pages_as_valid_empty_results() {
        let catalog = merge_home_catalog_pages(vec![
            (1, Ok(Vec::new())),
            (2, Ok(Vec::new())),
            (3, Ok(Vec::new())),
        ]);
        let home = build_home(Vec::new(), catalog).expect("valid empty pages are not request failures");

        assert!(home.rails.is_empty());
        assert!(home.warnings.is_empty());
    }

    #[test]
    fn returns_a_useful_error_when_every_catalog_page_fails_and_no_episodes_exist() {
        let catalog = merge_home_catalog_pages(vec![
            (1, Err("timeout".into())),
            (2, Err("timeout".into())),
            (3, Err("timeout".into())),
        ]);
        let error = match build_home(Vec::new(), catalog) {
            Ok(_) => panic!("home should fail when no usable content remains"),
            Err(error) => error,
        };

        assert!(error.contains("Home content could not be loaded"));
    }

    #[test]
    fn keeps_the_episode_rail_when_all_catalog_pages_fail() {
        let catalog = merge_home_catalog_pages(vec![
            (1, Err("timeout".into())),
            (2, Err("timeout".into())),
            (3, Err("timeout".into())),
        ]);
        let home = build_home(vec![card(99)], catalog)
            .expect("available episode content should survive catalog failures");

        assert_eq!(home.rails.len(), 1);
        assert_eq!(home.rails[0].title, "Latest episodes");
        assert_eq!(home.warnings.len(), 3);
    }
}

#[cfg(test)]
mod live_provider_smoke_tests {
    use crate::providers::{registry, ProviderAdapter, ANIME3RB_PROVIDER_ID};
    use std::collections::HashSet;

    struct ProviderSmokeCase {
        provider_id: &'static str,
        search_query: &'static str,
        expected_work_url: &'static str,
        detail_url: &'static str,
        episode_number: u32,
    }

    // Keep one representative, stable title per registered provider. Add a
    // matching case whenever a new adapter is registered so it cannot silently
    // skip the live smoke checks.
    const PROVIDER_CASES: &[ProviderSmokeCase] = &[ProviderSmokeCase {
        provider_id: ANIME3RB_PROVIDER_ID,
        search_query: "one piece",
        expected_work_url: "https://anime3rb.com/titles/one-piece",
        detail_url: "https://anime3rb.com/titles/one-piece",
        episode_number: 1,
    }];

    fn canonical_url(value: &str) -> &str {
        value.trim_end_matches('/')
    }

    #[tokio::test]
    #[ignore = "requires live provider pages; run the scheduled live-provider-smoke workflow"]
    async fn every_registered_provider_passes_live_rails_search_detail_and_playback_smoke() {
        let entries = registry().entries();
        assert!(
            !entries.is_empty(),
            "The provider registry is empty; configure at least one live smoke target."
        );

        let configured_ids: HashSet<&str> =
            PROVIDER_CASES.iter().map(|case| case.provider_id).collect();
        assert_eq!(
            configured_ids.len(),
            PROVIDER_CASES.len(),
            "Each provider must have exactly one live smoke target; duplicate provider IDs were found."
        );
        // The playback half of this smoke test reads Vid3rb player pages, so
        // it covers Anime3rb only. Every other provider module carries its own
        // `live_pages_still_match_the_parsers` test over home, detail, search
        // and sources.
        for id in &configured_ids {
            assert!(
                entries.iter().any(|entry| entry.id == *id),
                "[{id}] has a live smoke target but is not registered."
            );
        }

        for case in PROVIDER_CASES {
            let entry = entries
                .iter()
                .find(|entry| entry.id == case.provider_id)
                .unwrap_or_else(|| {
                    panic!(
                        "[{}] Provider is not registered but has a live smoke target.",
                        case.provider_id
                    )
                });
            let adapter = registry().get(case.provider_id).unwrap_or_else(|error| {
                panic!("[{}] Provider lookup failed: {error}", case.provider_id)
            });

            println!("[{}] Checking home rails...", case.provider_id);
            let home = adapter.home().await.unwrap_or_else(|error| {
                panic!("[{}] Home rails request failed: {error}", case.provider_id)
            });
            assert!(
                !home.rails.is_empty(),
                "[{}] Home returned no rails.",
                case.provider_id
            );
            assert!(
                home.rails.iter().all(|rail| !rail.items.is_empty()),
                "[{}] At least one home rail contained no cards.",
                case.provider_id
            );
            println!(
                "[{}] Home passed: {} non-empty rails.",
                case.provider_id,
                home.rails.len()
            );

            println!("[{}] Checking search...", case.provider_id);
            let results = adapter
                .search(case.search_query.to_owned())
                .await
                .unwrap_or_else(|error| {
                    panic!(
                        "[{}] Search for {:?} failed: {error}",
                        case.provider_id, case.search_query
                    )
                });
            let found = results.iter().any(|item| {
                canonical_url(&item.url) == canonical_url(case.expected_work_url)
            });
            assert!(
                found,
                "[{}] Search for {:?} did not return {}. Returned URLs: {:?}",
                case.provider_id,
                case.search_query,
                case.expected_work_url,
                results.iter().map(|item| &item.url).collect::<Vec<_>>()
            );

            println!("[{}] Checking work detail...", case.provider_id);
            let work = adapter
                .work(case.detail_url.to_owned())
                .await
                .unwrap_or_else(|error| {
                    panic!(
                        "[{}] Detail request for {} failed: {error}",
                        case.provider_id, case.detail_url
                    )
                })
                .unwrap_or_else(|| {
                    panic!(
                        "[{}] Detail adapter returned no work for {}.",
                        case.provider_id, case.detail_url
                    )
                });
            assert_eq!(
                work.provider, case.provider_id,
                "[{}] Detail returned a work for the wrong provider.",
                case.provider_id
            );
            assert!(
                !work.title.trim().is_empty(),
                "[{}] Detail returned an empty work title.",
                case.provider_id
            );
            println!(
                "[{}] Detail passed: {}.",
                case.provider_id, work.title
            );

            println!("[{}] Checking playback item extraction...", case.provider_id);
            let playback_items = adapter
                .playback_items(work)
                .await
                .unwrap_or_else(|error| {
                    panic!(
                        "[{}] Playback item extraction failed: {error}",
                        case.provider_id
                    )
                })
                .unwrap_or_else(|| {
                    panic!(
                        "[{}] Provider does not expose playback items for the smoke target.",
                        case.provider_id
                    )
                });
            let item = playback_items
                .iter()
                .find(|item| item.number == case.episode_number)
                .unwrap_or_else(|| {
                    panic!(
                        "[{}] Playback item {} was not found. Available item numbers: {:?}",
                        case.provider_id,
                        case.episode_number,
                        playback_items.iter().map(|item| item.number).collect::<Vec<_>>()
                    )
                });

            println!(
                "[{}] Checking episode and player URL extraction...",
                case.provider_id
            );
            let episode_html = super::get(&item.url).await.unwrap_or_else(|error| {
                panic!(
                    "[{}] Episode page request failed for {}: {error}",
                    case.provider_id, item.url
                )
            });
            let player_url = super::extract_episode_player_url(&super::unescape(&episode_html))
                .unwrap_or_else(|| {
                    panic!(
                        "[{}] Episode page {} no longer exposes a supported Vid3rb player URL.",
                        case.provider_id, item.url
                    )
                });
            assert!(
                super::valid_vid3rb_player_url(&player_url),
                "[{}] Extracted player URL failed the provider allowlist: {}",
                case.provider_id,
                player_url
            );

            println!("[{}] Checking playback source extraction...", case.provider_id);
            let player_page = super::get(&player_url).await.unwrap_or_else(|error| {
                panic!(
                    "[{}] Player page request failed for {}: {error}",
                    case.provider_id, player_url
                )
            });
            let sources = super::extract_video_sources_from_page(&player_page).unwrap_or_else(|| {
                panic!(
                    concat!(
                        "[{}] Player page {} no longer exposes a parseable video_sources assignment. ",
                        "The interactive WebView capture fallback is not exercised by this headless smoke test."
                    ),
                    case.provider_id, player_url
                )
            });
            let offers = super::playback_offers_from_sources(sources);
            assert!(
                !offers.is_empty(),
                "[{}] Player page {} produced no free playable offers.",
                case.provider_id,
                player_url
            );
            println!(
                "[{}] Playback passed: {} playable offers extracted.",
                case.provider_id,
                offers.len()
            );

            // Ensure the registry metadata checked above remains tied to the
            // same adapter that performed all requests.
            assert_eq!(entry.id, adapter.entry().id);
        }
    }
}

#[cfg(test)]
mod source_parser_tests {
    use serde_json::json;

    #[test]
    fn parses_source_arrays_and_wrapped_payloads() {
        let direct = r#"[{"label":"1080p","res":"1080","src":"https://video.example/1080.m3u8"}]"#;
        let parsed = super::parse_video_sources(direct).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].res, Some(1080));

        let wrapped = json!({
            "data": {
                "sources": [
                    {"label":"720p","res":"720","src":"https://video.example/720.m3u8"}
                ]
            }
        });
        let parsed = super::parse_video_sources(&wrapped.to_string()).unwrap();
        assert_eq!(parsed[0].res, Some(720));
    }

    #[test]
    fn accepts_numeric_and_p_suffixed_resolutions() {
        assert_eq!(super::source_resolution(Some(&json!(720))), Some(720));
        assert_eq!(super::source_resolution(Some(&json!(720.0))), Some(720));
        assert_eq!(super::source_resolution(Some(&json!("720"))), Some(720));
        assert_eq!(super::source_resolution(Some(&json!("720p"))), Some(720));
        assert_eq!(super::source_resolution(Some(&json!(" 1080P "))), Some(1080));
    }

    #[test]
    fn preserves_unknown_resolutions_instead_of_coercing_them_to_zero() {
        assert_eq!(super::source_resolution(None), None);
        assert_eq!(super::source_resolution(Some(&json!(null))), None);
        assert_eq!(super::source_resolution(Some(&json!("auto"))), None);
        assert_eq!(super::source_resolution(Some(&json!("720p HD"))), None);
        assert_eq!(super::source_resolution(Some(&json!(0))), None);
        assert_eq!(super::source_resolution(Some(&json!(720.5))), None);
    }

    #[test]
    fn label_resolution_reads_the_quality_from_the_label() {
        use crate::scrape::parsing::sources::label_resolution;
        assert_eq!(label_resolution(Some(&json!("[1080p]"))), Some(1080));
        assert_eq!(label_resolution(Some(&json!("720p HD"))), Some(720));
        assert_eq!(label_resolution(Some(&json!("جودة 480P"))), Some(480));
        assert_eq!(label_resolution(Some(&json!("Server 1"))), None);
        assert_eq!(label_resolution(Some(&json!("10800p"))), None);
        assert_eq!(label_resolution(None), None);
    }

    #[test]
    fn creates_fallback_labels_without_overwriting_provider_labels() {
        assert_eq!(super::source_label(None, Some(720)), "720p");
        assert_eq!(super::source_label(Some(&json!("  ")), Some(1080)), "1080p");
        assert_eq!(super::source_label(None, None), "Unknown quality");
        assert_eq!(super::source_label(Some(&json!("  Full HD  ")), Some(1080)), "Full HD");
    }

    #[test]
    fn normalizes_sources_with_numeric_resolution_and_missing_label() {
        let item = json!({
            "res": 720,
            "src": "https://video.example/720.m3u8",
            "premium": false
        });
        let source = super::normalize_source(&item).unwrap();
        assert_eq!(source.res, Some(720));
        assert_eq!(source.label, "720p");
        assert_eq!(source.src, "https://video.example/720.m3u8");

        let unknown = json!({
            "src": "https://video.example/auto.m3u8"
        });
        let source = super::normalize_source(&unknown).unwrap();
        assert_eq!(source.res, None);
        assert_eq!(source.label, "Unknown quality");
    }

    #[test]
    fn rejects_source_payloads_without_playable_urls() {
        assert!(super::parse_video_sources(r#"[{"label":"1080p","res":"1080"}]"#).is_err());
        assert!(super::parse_video_sources("not json").is_err());
    }
}


#[cfg(test)]
mod image_url_tests {
    use serde_json::json;

    #[test]
    fn supports_string_image_urls() {
        assert_eq!(
            super::image_url(Some(&json!("https://images.anime3rb.com/poster.jpg"))),
            "https://images.anime3rb.com/poster.jpg"
        );
    }

    #[test]
    fn supports_image_objects_and_arrays() {
        let object = json!({
            "@type": "ImageObject",
            "contentUrl": "https://images.anime3rb.com/object.jpg"
        });
        assert_eq!(
            super::image_url(Some(&object)),
            "https://images.anime3rb.com/object.jpg"
        );

        let array = json!([
            {"@type": "ImageObject", "url": "https://images.anime3rb.com/first.jpg"},
            "https://images.anime3rb.com/second.jpg"
        ]);
        assert_eq!(
            super::image_url(Some(&array)),
            "https://images.anime3rb.com/first.jpg"
        );
    }

    #[test]
    fn ignores_empty_or_unsupported_image_values() {
        assert_eq!(super::image_url(None), "");
        assert_eq!(super::image_url(Some(&json!({ "name": "missing" }))), "");
        assert_eq!(super::image_url(Some(&json!("  "))), "");
    }
}

#[cfg(test)]
mod external_url_validation_tests {
    use serde_json::json;

    #[test]
    fn accepts_only_expected_anime_and_episode_routes() {
        assert!(super::anime3rb_title_slug("https://anime3rb.com/titles/one-piece").is_ok());
        assert!(super::anime3rb_title_slug("https://www.anime3rb.com/titles/one-piece").is_ok());
        // Current Anime3rb episode pages use /episode/{anime-slug}/{episode-number}.
        assert!(super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/kashita-maryoku-wa-revo-barai-de-kyousei-choushuu/9"
        ));
        assert!(super::valid_anime3rb_episode_url(
            "https://www.anime3rb.com/episode/one-piece/101"
        ));
        // This old one-segment URL redirects to the homepage, so reject it.
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/one-piece-1"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/one-piece/not-a-number"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/one-piece/0"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/one-piece/9/extra"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode//9"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com/episode/one-piece/9/"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://anime3rb.com:8443/episode/one-piece/9"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "https://user@anime3rb.com/episode/one-piece/9"
        ));
        assert!(!super::valid_anime3rb_episode_url(
            "http://anime3rb.com/episode/one-piece/9"
        ));
        assert!(!super::anime3rb_title_slug("http://anime3rb.com/titles/one-piece").is_ok());
        assert!(!super::anime3rb_title_slug("https://anime3rb.com.evil.test/titles/one-piece").is_ok());
        assert!(!super::anime3rb_title_slug("https://user@anime3rb.com/titles/one-piece").is_ok());
        assert!(!super::anime3rb_title_slug("https://anime3rb.com:8443/titles/one-piece").is_ok());
        assert!(!super::anime3rb_title_slug("https://anime3rb.com/episode/one-piece-1").is_ok());
        assert!(!super::anime3rb_title_slug("https://anime3rb.com/titles/one-piece/extra").is_ok());
        assert!(!super::valid_anime3rb_episode_url("https://evil.test/episode/one-piece-1"));
    }

    #[test]
    fn validates_player_pages_before_capture() {
        assert!(super::valid_vid3rb_player_url("https://vid3rb.com/player?id=episode-1"));
        assert!(super::valid_vid3rb_player_url("https://www.vid3rb.com/embed/episode-1"));
        assert!(!super::valid_vid3rb_player_url("http://vid3rb.com/player?id=1"));
        assert!(!super::valid_vid3rb_player_url("https://vid3rb.com.evil.test/player?id=1"));
        assert!(!super::valid_vid3rb_player_url("https://user@vid3rb.com/player?id=1"));
        assert!(!super::valid_vid3rb_player_url("https://vid3rb.com:8443/player?id=1"));
        assert!(!super::valid_vid3rb_player_url("https://vid3rb.com/unrelated"));
        assert!(!super::valid_vid3rb_player_url("https://vid3rb.com/player-evil?id=1"));
        assert!(!super::valid_vid3rb_player_url("https://vid3rb.com/embedder?id=1"));
    }

    #[test]
    fn validates_thumbnail_and_image_proxy_urls() {
        assert!(super::valid_vid3rb_thumbnail_url(
            "https://thumbnails.vid3rb.com/episode-1/thumbnails.vtt"
        ));
        assert!(!super::valid_vid3rb_thumbnail_url(
            "https://user@thumbnails.vid3rb.com/episode-1/thumbnails.vtt"
        ));
        assert!(!super::valid_vid3rb_thumbnail_url(
            "https://thumbnails.vid3rb.com:8443/episode-1/thumbnails.vtt"
        ));
        assert!(!super::valid_vid3rb_thumbnail_url(
            "https://thumbnails.vid3rb.com/episode-1/other.vtt"
        ));

        assert!(super::valid_anime3rb_image_url(
            "https://images.anime3rb.com/posters/one-piece.jpg"
        ));
        // Relative card images resolve to the main site and must still load.
        assert!(super::valid_anime3rb_image_url(
            "https://anime3rb.com/posters/one-piece.webp"
        ));
        assert!(super::valid_anime3rb_image_url(
            "https://www.anime3rb.com/storage/posters/school-days.jpg"
        ));
        assert!(!super::valid_anime3rb_image_url(
            "https://anime3rb.com.evil.test/poster.jpg"
        ));
        assert_eq!(
            super::https_image_url("http://images.anime3rb.com/a.jpg"),
            "https://images.anime3rb.com/a.jpg"
        );
        assert!(!super::valid_anime3rb_image_url(
            "https://images.anime3rb.com.evil.test/poster.jpg"
        ));
        assert!(!super::valid_anime3rb_image_url(
            "https://user@images.anime3rb.com/poster.jpg"
        ));
        assert!(!super::valid_anime3rb_image_url(
            "https://images.anime3rb.com:8443/poster.jpg"
        ));
    }

    #[test]
    fn accepts_https_provider_hosts_but_rejects_unsafe_source_authorities() {
        assert!(super::valid_video_source_url("https://video.vid3rb.com/signed/stream.m3u8"));
        assert!(super::valid_video_source_url("https://cdn.provider.example/video.m3u8?token=abc"));
        assert!(!super::valid_video_source_url("http://cdn.provider.example/video.m3u8"));
        assert!(!super::valid_video_source_url("javascript:alert(1)"));
        assert!(!super::valid_video_source_url("https://user@cdn.provider.example/video.m3u8"));
        assert!(!super::valid_video_source_url("https://127.0.0.1/video.m3u8"));
        assert!(!super::valid_video_source_url("https://localhost/video.m3u8"));
        assert!(!super::valid_video_source_url("https://localhost./video.m3u8"));
        assert!(!super::valid_video_source_url("https://router.home.arpa/video.m3u8"));
        assert!(!super::valid_video_source_url("https://service.internal/video.m3u8"));
        assert!(!super::valid_video_source_url("https://[::1]/video.m3u8"));
        assert!(!super::valid_video_source_url("https://2130706433/video.m3u8"));
        assert!(!super::valid_video_source_url("https://cdn.provider.example:8443/video.m3u8"));
    }

    #[test]
    fn source_parser_discards_invalid_urls_and_requires_one_valid_source() {
        let payload = json!([
            {"label":"bad","res":"720","src":"http://bad.example/video.m3u8"},
            {"label":"good","res":"1080","src":"https://cdn.provider.example/video.m3u8"}
        ]);
        let parsed = super::parse_video_sources(&payload.to_string()).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].label, "good");

        assert!(super::parse_video_sources(
            r#"[{"label":"bad","res":"720","src":"http://bad.example/video.m3u8"}]"#
        ).is_err());
    }

    #[test]
    fn extracted_player_urls_are_validated_before_returning() {
        let valid = r#"<script>window.data = {"video_url":"https:\\/\\/vid3rb.com\\/player?id=1"};</script>"#;
        assert_eq!(
            super::extract_episode_player_url(valid).as_deref(),
            Some("https://vid3rb.com/player?id=1")
        );
        let invalid = r#"<script>window.data = {"video_url":"https:\\/\\/evil.example\\/player?id=1"};</script>"#;
        assert!(super::extract_episode_player_url(invalid).is_none());
    }
}


#[cfg(test)]
mod episode_thumbnail_tests {
    #[test]
    fn extracts_player_url_from_episode_page_markup() {
        let html = r#"<script>window.data = {"video_url":"https:\\\\/\\\\/vid3rb.com\\\\/player?id=episode-1"};</script>"#;
        assert_eq!(
            super::extract_episode_player_url(html).as_deref(),
            Some("https://vid3rb.com/player?id=episode-1")
        );
    }

    #[test]
    fn extracts_player_url_with_single_escaped_slashes() {
        let html = r#"<script>window.data = {"video_url":"https:\\/\\/vid3rb.com/player?id=episode-2"};</script>"#;
        assert_eq!(
            super::extract_episode_player_url(html).as_deref(),
            Some("https://vid3rb.com/player?id=episode-2")
        );
    }

    #[test]
    fn rejects_untrusted_or_non_https_player_urls() {
        let external = r#"<script>window.data = {"video_url":"https://evil.example/player"};</script>"#;
        let insecure = r#"<script>window.data = {"video_url":"http://vid3rb.com/player"};</script>"#;
        assert!(super::extract_episode_player_url(external).is_none());
        assert!(super::extract_episode_player_url(insecure).is_none());
    }

    #[test]
    fn ignores_markup_without_a_player_url() {
        assert!(super::extract_episode_player_url("<html></html>").is_none());
    }
}

#[cfg(test)]
mod kitsu_thumbnail_tests {
    use serde_json::json;

    #[test]
    fn normalizes_titles_and_requires_an_exact_catalog_match() {
        assert_eq!(super::normalize_kitsu_title("One Piece"), "onepiece");
        assert_eq!(super::normalize_kitsu_title("ONE-PIECE!"), "onepiece");

        let one_piece = json!({
            "attributes": {
                "slug": "one-piece",
                "canonicalTitle": "One Piece",
                "titles": { "en": "One Piece", "ja_jp": "ONE PIECE" }
            }
        });
        let film = json!({
            "attributes": {
                "slug": "one-piece-film-z",
                "canonicalTitle": "One Piece Film: Z",
                "titles": { "en": "One Piece Film Z" }
            }
        });

        assert_eq!(super::kitsu_match_score(&one_piece, "onepiece", "onepiece"), 3);
        assert_eq!(super::kitsu_match_score(&one_piece, "onepiece", "different"), 2);
        assert_eq!(super::kitsu_match_score(&film, "onepiece", "onepiece"), 0);
    }

    #[test]
    fn episode_pages_use_twenty_item_offsets() {
        assert_eq!(super::kitsu_episode_page_offset(1), 0);
        assert_eq!(super::kitsu_episode_page_offset(20), 0);
        assert_eq!(super::kitsu_episode_page_offset(21), 20);
        assert_eq!(super::kitsu_episode_page_offset(41), 40);
    }

    #[test]
    fn accepts_only_kitsu_image_hosts_over_https() {
        assert!(super::valid_kitsu_image_url(
            "https://media.kitsu.app/episodes/thumbnails/123/original.jpg"
        ));
        assert!(super::valid_kitsu_image_url(
            "https://media.kitsu.io/episodes/thumbnails/123/original.jpg"
        ));
        assert!(!super::valid_kitsu_image_url("http://media.kitsu.app/image.jpg"));
        assert!(!super::valid_kitsu_image_url("https://evil.example/image.jpg"));
    }

    #[test]
    fn extracts_only_numbered_episode_images_from_a_kitsu_page() {
        let payload = json!({
            "data": [
                {
                    "attributes": {
                        "number": 21,
                        "thumbnail": {
                            "original": "https://media.kitsu.app/episodes/thumbnails/21/original.jpg"
                        }
                    }
                },
                {
                    "attributes": {
                        "number": 22,
                        "thumbnail": { "original": "https://wrong.example/22.jpg" }
                    }
                },
                {
                    "attributes": {
                        "number": 23,
                        "thumbnail": { "original": null }
                    }
                }
            ]
        });

        let images = super::parse_kitsu_episode_images(&payload);
        assert_eq!(
            images.get(&21).map(String::as_str),
            Some("https://media.kitsu.app/episodes/thumbnails/21/original.jpg")
        );
        assert!(!images.contains_key(&22));
        assert!(!images.contains_key(&23));
    }

    #[test]
    fn accepts_only_anime3rb_title_urls_for_mapping() {
        assert_eq!(
            super::anime3rb_title_slug("https://anime3rb.com/titles/one-piece").unwrap(),
            "one-piece"
        );
        assert!(super::anime3rb_title_slug("https://evil.example/titles/one-piece").is_err());
        assert!(super::anime3rb_title_slug("https://anime3rb.com/episode/1").is_err());
    }
}


#[cfg(test)]
mod external_artwork_tests {
    use serde_json::json;

    #[test]
    fn anizip_prefers_absolute_episode_number_and_rejects_untrusted_hosts() {
        let payload = json!({
            "episodes": {
                "1": {
                    "episodeNumber": 1,
                    "absoluteEpisodeNumber": 101,
                    "image": "https://artworks.thetvdb.com/still-101.jpg"
                },
                "2": {
                    "episodeNumber": 2,
                    "image": "https://image.tmdb.org/t/p/w500/still-2.jpg"
                },
                "3": {
                    "episodeNumber": 3,
                    "image": "https://evil.example/still-3.jpg"
                }
            }
        });
        let images = super::parse_anizip_episode_images(&payload);
        assert_eq!(
            images.get(&101).map(String::as_str),
            Some("https://artworks.thetvdb.com/still-101.jpg")
        );
        assert_eq!(
            images.get(&2).map(String::as_str),
            Some("https://image.tmdb.org/t/p/w500/still-2.jpg")
        );
        assert!(!images.contains_key(&3));
    }

    #[test]
    fn exact_nogitsu_matching_does_not_select_a_related_movie() {
        let wanted_name = super::normalize_artwork_title("One Piece");
        let wanted_slug = super::normalize_artwork_title("one-piece");
        let series = json!({ "slug": "one-piece", "title": "ONE PIECE" });
        let film = json!({ "slug": "one-piece-film-z", "title": "One Piece Film: Z" });
        assert_eq!(super::nogitsu_match_score(&series, &wanted_name, &wanted_slug), 3);
        assert_eq!(super::nogitsu_match_score(&film, &wanted_name, &wanted_slug), 0);
    }

    #[test]
    fn parses_only_nogitsu_unit_images_from_their_cdn() {
        let payload = json!({
            "items": [
                {
                    "number": 1,
                    "image": { "url": "https://cdn.nogitsu.com/images/unit/still/one-piece-1.jpg" }
                },
                {
                    "number": 2,
                    "image": { "url": "https://evil.example/image.jpg" }
                },
                {
                    "number": 3,
                    "image": null
                }
            ]
        });
        let images = super::parse_nogitsu_unit_images(&payload);
        assert_eq!(
            images.get(&1).map(String::as_str),
            Some("https://cdn.nogitsu.com/images/unit/still/one-piece-1.jpg")
        );
        assert!(!images.contains_key(&2));
        assert!(!images.contains_key(&3));
    }

    #[test]
    fn validates_episode_still_urls_from_all_three_providers() {
        assert!(super::valid_episode_artwork_url(
            "https://media.kitsu.app/episodes/thumbnails/1/original.jpg"
        ));
        assert!(super::valid_episode_artwork_url(
            "https://artworks.thetvdb.com/banners/v4/episode/1/screencap/still.jpg"
        ));
        assert!(super::valid_episode_artwork_url(
            "https://image.tmdb.org/t/p/w500/still.jpg"
        ));
        assert!(super::valid_episode_artwork_url(
            "https://cdn.nogitsu.com/images/unit/still/one-piece-1.jpg"
        ));
        assert!(!super::valid_episode_artwork_url("https://evil.example/still.jpg"));
        assert!(!super::valid_episode_artwork_url("http://image.tmdb.org/still.jpg"));
    }
}


#[cfg(test)]
mod player_page_source_tests {
    use serde_json::json;

    #[test]
    fn prefers_the_largest_populated_source_assignment() {
        let page = r#"<script>
            var video_sources = [];
            video_sources = [
                {"label":"720p","res":"720","src":"https://video.example/720.m3u8"},
                {"label":"1080p","res":"1080","src":"https://video.example/1080.m3u8"}
            ];
        </script>"#;

        let sources = super::extract_video_sources_from_page(page).unwrap();
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[1].res, Some(1080));
    }

    #[test]
    fn parses_nested_arrays_and_ignores_brackets_inside_source_urls() {
        let page = r#"<script>
            video_sources = [{
                "label":"720p",
                "res":"720",
                "metadata":{"tracks":["one","two"]},
                "src":"https://video.example/episode[1].m3u8"
            }];
        </script>"#;

        let sources = super::extract_video_sources_from_page(page).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].res, Some(720));
    }

    #[test]
    fn ignores_empty_or_invalid_player_assignments() {
        assert!(super::extract_video_sources_from_page(
            "video_sources = []; video_sources = not_json;"
        ).is_none());

        let page = format!(
            "video_sources = {};",
            json!([{"label":"missing src","res":"720"}])
        );
        assert!(super::extract_video_sources_from_page(&page).is_none());
    }
}

#[cfg(test)]
mod premium_source_policy_tests {
    use serde_json::json;

    #[test]
    fn filters_sources_marked_premium_or_labeled_premium() {
        let sources = vec![
            json!({"label": "1080p", "premium": false, "src": "https://video.example/free.m3u8"}),
            json!({"label": "720p", "premium": true, "src": "https://video.example/flagged.m3u8"}),
            json!({"label": "480p Premium", "premium": false, "src": "https://video.example/labeled.m3u8"}),
            json!({"label": "PREMIUM 360p", "src": "https://video.example/case.m3u8"}),
        ];

        let free: Vec<_> = sources
            .iter()
            .filter(|source| !super::is_premium_source(source))
            .collect();

        assert_eq!(free.len(), 1);
        assert_eq!(free[0]["label"], "1080p");
    }

    #[test]
    fn returns_no_free_candidates_when_every_source_is_premium() {
        let sources = vec![
            json!({"label": "1080p Premium", "premium": false}),
            json!({"label": "720p", "premium": true}),
        ];

        let free: Vec<_> = sources
            .iter()
            .filter(|source| !super::is_premium_source(source))
            .collect();

        assert!(free.is_empty());
    }

    #[test]
    fn parser_exposes_only_free_sources() {
        let body = json!([
            {"label": "1080p", "premium": false, "src": "https://video.example/free.m3u8"},
            {"label": "720p", "premium": true, "src": "https://video.example/flagged.m3u8"},
            {"label": "480p Premium", "premium": false, "src": "https://video.example/labeled.m3u8"}
        ]).to_string();

        let parsed = super::parse_video_sources(&body).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].label, "1080p");
    }

    #[test]
    fn parser_returns_an_empty_list_for_premium_only_source_responses() {
        let body = json!([
            {"label": "1080p Premium", "premium": false, "src": "https://video.example/premium-1080.m3u8"},
            {"label": "720p", "premium": true, "src": "https://video.example/premium-720.m3u8"}
        ]).to_string();

        let parsed = super::parse_video_sources(&body).unwrap();
        assert!(parsed.is_empty());
    }

    #[test]
    fn direct_page_extraction_keeps_premium_only_result_without_requesting_capture_fallback() {
        let page = r#"<script>
            var video_sources = [
                {"label":"1080p","premium":true,"src":"https://video.example/premium-1080.m3u8"}
            ];
        </script>"#;

        let parsed = super::extract_video_sources_from_page(page).unwrap();
        assert!(parsed.is_empty());
    }
}


#[cfg(test)]
mod catalog_sorting_tests {
    use super::{
        extract_catalog_cards, find_livewire_component_snapshot, parse_catalog_sort_controls,
        supports_catalog_sort_value,
    };

    #[test]
    fn exposes_only_sort_values_and_direction_bound_by_the_provider() {
        let html = r#"
            <div wire:snapshot='{"data":{"sortBy":"score","ascending":true},"memo":{"name":"catalog"}}'>
                <label>ترتيب بـ
                    <select wire:model.live="sortBy">
                        <option value="title">الاسم</option>
                        <option value="score" selected>التقييم</option>
                    </select>
                </label>
                <label><input type="checkbox" wire:model="ascending" checked> ترتيب تصاعدي</label>
            </div>
        "#;
        let controls = parse_catalog_sort_controls(html).expect("provider sort control is present");

        assert_eq!(controls.sort_property, "sortBy");
        assert_eq!(controls.direction_property.as_deref(), Some("ascending"));
        assert_eq!(controls.selected_sort.as_deref(), Some("score"));
        assert_eq!(controls.ascending, Some(true));
        assert_eq!(
            controls.options.iter().map(|option| option.value.as_str()).collect::<Vec<_>>(),
            vec!["title", "score"]
        );
        assert!(supports_catalog_sort_value(&controls, "score"));
        assert!(!supports_catalog_sort_value(&controls, "popularity"));
    }


    #[test]
    fn locates_search_component_by_livewire_memo_name() {
        let html = r#"
            <div wire:snapshot='{"data":{"query":"","ready":false},"memo":{"name":"search"}}'></div>
        "#;
        let snapshot = find_livewire_component_snapshot(html, "search")
            .expect("search component should be found by memo name");
        assert_eq!(
            snapshot.1.pointer("/memo/name").and_then(serde_json::Value::as_str),
            Some("search")
        );
    }

    #[test]
    fn sort_controls_do_not_depend_on_localized_headings_or_label_position() {
        let html = r#"
            <div wire:snapshot='{"data":{"sortBy":"score","ascending":false},"memo":{"name":"catalog"}}'>
                <section>
                    <select wire:model.live="sortBy">
                        <option value="title">Title</option>
                        <option value="score" selected>Rating</option>
                    </select>
                </section>
                <footer><input type="checkbox" wire:model="ascending"></footer>
            </div>
        "#;
        let controls = parse_catalog_sort_controls(html)
            .expect("semantic bindings should be enough to identify controls");
        assert_eq!(controls.sort_property, "sortBy");
        assert_eq!(controls.direction_property.as_deref(), Some("ascending"));
        assert_eq!(controls.ascending, Some(false));
    }

    #[test]
    fn reads_html_escaped_snapshot_in_a_double_quoted_attribute() {
        let html = r#"
            <div wire:snapshot="{&quot;data&quot;:{&quot;sortBy&quot;:&quot;score&quot;},&quot;memo&quot;:{&quot;name&quot;:&quot;catalog&quot;}}">
                <label>Sort by
                    <select wire:model="sortBy">
                        <option value="score">Score</option>
                    </select>
                </label>
            </div>
        "#;
        let controls = parse_catalog_sort_controls(html)
            .expect("HTML-escaped Livewire snapshot should be parsed");

        assert_eq!(controls.selected_sort.as_deref(), Some("score"));
        assert_eq!(controls.options[0].value, "score");
    }

    #[test]
    fn ignores_pages_without_a_provider_sort_control() {
        assert!(parse_catalog_sort_controls(
            r#"<h1>قائمة الأنمي</h1><p>ترتيب بـ</p><div>no bound select</div>"#
        ).is_none());
    }

    #[test]
    fn preserves_provider_order_instead_of_reordering_titles_locally() {
        let html = r#"
            <a href="https://anime3rb.com/titles/second"><img src="second.webp"><div><h4>Second</h4></div></a>
            <a href="https://anime3rb.com/titles/first"><img src="first.webp"><div><h4>First</h4></div></a>
        "#;
        let cards = extract_catalog_cards(html).expect("catalog cards parse");

        assert_eq!(
            cards.iter().map(|item| item.name.as_str()).collect::<Vec<_>>(),
            vec!["Second", "First"]
        );
    }
}



#[cfg(test)]
mod structural_card_parser_tests {
    use super::{parse_provider_cards, ProviderCardKind, ProviderError};

    #[test]
    fn accepts_wrapper_changes_lazy_images_www_hosts_and_relative_urls() {
        let html = r#"
            <main class="results">
                <article class="outer-card">
                    <div class="inner">
                        <a class="card-link" href="https://www.anime3rb.com/titles/one-piece/?from=search">
                            <picture><img alt="One Piece" data-lazy-src="/posters/one-piece.webp"></picture>
                            <div class="metadata"><h3><span>One</span> Piece</h3></div>
                        </a>
                    </div>
                </article>
                <section>
                    <a href="/titles/frieren/">
                        <div class="poster"><img data-src="/posters/frieren.webp" alt="Frieren"></div>
                        <div class="details"><h2>Frieren</h2></div>
                    </a>
                </section>
            </main>
        "#;
        let cards = parse_provider_cards(html, ProviderCardKind::Catalog, "search")
            .expect("wrapped and lazy-loaded cards should parse");
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].name, "One Piece");
        assert_eq!(cards[0].url, "https://anime3rb.com/titles/one-piece");
        assert_eq!(cards[0].image, "https://anime3rb.com/posters/one-piece.webp");
        assert_eq!(cards[1].name, "Frieren");
        assert_eq!(cards[1].url, "https://anime3rb.com/titles/frieren");
    }

    #[test]
    fn supports_srcset_when_no_single_image_source_exists() {
        let html = r#"
            <div class="result-shell">
                <a href="https://anime3rb.com/titles/blue-lock">
                    <h4>Blue Lock</h4>
                    <img srcset="/images/blue-lock.webp 1x, /images/blue-lock@2x.webp 2x">
                </a>
            </div>
        "#;
        let cards = parse_provider_cards(html, ProviderCardKind::Catalog, "search")
            .expect("srcset should provide a usable image");
        assert_eq!(cards[0].image, "https://anime3rb.com/images/blue-lock.webp");
    }


    #[test]
    fn resolves_srcset_from_picture_source_when_img_has_only_a_placeholder() {
        let html = r#"
            <a href="/titles/blue-lock">
                <picture>
                    <source data-srcset="/images/blue-lock.webp 1x, /images/blue-lock@2x.webp 2x">
                    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Blue Lock">
                </picture>
                <h3>Blue Lock</h3>
            </a>
        "#;
        let cards = parse_provider_cards(html, ProviderCardKind::Catalog, "search")
            .expect("picture source should provide the non-placeholder image");
        assert_eq!(cards[0].image, "https://anime3rb.com/images/blue-lock.webp");
    }

    #[test]
    fn distinguishes_explicit_empty_results_from_missing_or_changed_markup() {
        let empty = r#"<section class="no-results">No results found</section>"#;
        assert!(parse_provider_cards(empty, ProviderCardKind::Catalog, "search")
            .expect("explicit empty result is valid")
            .is_empty());

        let changed = r#"<main><div class="unrecognized"><span>Welcome</span></div></main>"#;
        assert!(matches!(
            parse_provider_cards(changed, ProviderCardKind::Catalog, "search"),
            Err(ProviderError::LayoutChanged { flow: "search", .. })
        ));
    }

    #[test]
    fn accepts_lazy_episode_cards_with_www_urls() {
        let html = r#"
            <div class="episode-wrapper">
                <a href="https://www.anime3rb.com/episode/one-piece/1200">
                    <img data-original="/episodes/1200.webp" alt="One Piece الحلقة 1200">
                    <div><h3>One Piece الحلقة 1200</h3></div>
                </a>
            </div>
        "#;
        let cards = parse_provider_cards(html, ProviderCardKind::Episode, "home episodes")
            .expect("episode card should parse");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].episode, Some(1200));
        assert_eq!(cards[0].url, "https://anime3rb.com/episode/one-piece/1200");
    }
}

#[cfg(test)]
mod related_anime_tests {
    use super::parse_related_anime;

    #[test]
    fn extracts_provider_suggestions_and_excludes_current_and_duplicate_titles() {
        let html = r#"
            <h2>أنميات مشابهة مقترحة</h2>
            <a href="https://anime3rb.com/titles/current"><img src="current.webp"><div><h4>Current Anime</h4></div></a>
            <a href="https://anime3rb.com/titles/related-one"><img src="one.webp"><div><h4>Related One</h4></div></a>
            <a href="https://anime3rb.com/titles/related-one"><img src="duplicate.webp"><div><h4>Related One Duplicate</h4></div></a>
            <a href="https://anime3rb.com/titles/related-two"><img src="two.webp"><div><h4>Related Two</h4></div></a>
            <p>جارٍ تحميل التعليقات</p>
            <a href="https://anime3rb.com/titles/outside"><img src="outside.webp"><div><h4>Outside Section</h4></div></a>
        "#;

        let related = parse_related_anime(html, "https://anime3rb.com/titles/current/");

        assert_eq!(related.len(), 2);
        assert_eq!(related[0].name, "Related One");
        assert_eq!(related[0].url, "https://anime3rb.com/titles/related-one");
        assert_eq!(related[1].name, "Related Two");
        assert!(related.iter().all(|item| item.episode.is_none()));
    }

    #[test]
    fn returns_no_suggestions_when_the_provider_section_is_missing_or_unbounded() {
        assert!(parse_related_anime("<h1>Anime</h1>", "https://anime3rb.com/titles/current").is_empty());
        assert!(parse_related_anime(
            "<h2>أنميات مشابهة مقترحة</h2><p>No provider cards</p>",
            "https://anime3rb.com/titles/current",
        ).is_empty());
    }

    #[test]
    fn skips_cards_with_missing_names_or_images() {
        let html = r#"
            أنميات مشابهة مقترحة
            <a href="https://anime3rb.com/titles/no-name"><img src="poster.webp"><div><h4></h4></div></a>
            <a href="https://anime3rb.com/titles/no-image"><img src=""><div><h4>No Image</h4></div></a>
            جارٍ تحميل التعليقات
        "#;

        assert!(parse_related_anime(html, "https://anime3rb.com/titles/current").is_empty());
    }
}

#[cfg(test)]
mod provider_adapter_fixture_tests {
    use super::*;

    const HOME: &str = include_str!("../tests/fixtures/anime3rb/home.html");
    const BROWSE: &str = include_str!("../tests/fixtures/anime3rb/browse.html");
    const SEARCH: &str = include_str!("../tests/fixtures/anime3rb/search.html");
    const ANIME: &str = include_str!("../tests/fixtures/anime3rb/anime.html");
    const EPISODE: &str = include_str!("../tests/fixtures/anime3rb/episode.html");

    #[test]
    fn provider_contract_fixtures_cover_home_browse_search_anime_and_episode() {
        let home = parse_home_episode_cards(HOME).expect("home episode cards parse");
        assert_eq!(home.len(), 2);
        assert_eq!(home[0].episode, Some(1200));
        assert_eq!(home[1].name, "Jujutsu Kaisen Episode 24");

        let browse = parse_browse_page_html(BROWSE).expect("browse page parses");
        assert_eq!(browse.items.len(), 2);
        assert_eq!(browse.items[0].name, "One Piece");
        assert_eq!(browse.selected_sort.as_deref(), Some("score"));
        assert_eq!(browse.ascending, Some(true));
        assert_eq!(browse.sort_options.len(), 2);

        let search = extract_search_cards(SEARCH).expect("search cards parse");
        assert_eq!(search.len(), 2);
        assert_eq!(search[1].name, "Frieren");

        let anime = parse_anime_page("https://anime3rb.com/titles/one-piece", ANIME)
            .expect("anime fixture parses");
        assert_eq!(anime.name, "One Piece");
        assert_eq!(anime.episodes.len(), 2);
        assert_eq!(anime.episodes[0].number, 1);
        assert_eq!(anime.episodes[1].number, 2);
        assert_eq!(anime.related.len(), 1);
        assert_eq!(anime.related[0].name, "Frieren");

        let player_url = extract_episode_player_url(EPISODE)
            .expect("episode fixture contains a player URL");
        assert_eq!(player_url, "https://vid3rb.com/player?id=one-piece-1");
        let sources = extract_video_sources_from_page(EPISODE)
            .expect("episode fixture contains parsed source candidates");
        assert_eq!(sources.len(), 1, "Premium sources must remain filtered");
        assert_eq!(sources[0].res, Some(1080));
        assert!(!sources[0].premium);

        let work = media_work_from_detail(&anime, MediaKind::Anime).unwrap();
        assert_eq!(work.id, "anime3rb:one-piece");
        assert_eq!(work.provider, ANIME3RB_PROVIDER_ID);
        let items = playback_items_from_detail(&work, &anime);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].work_id, work.id);
        let offers = playback_offers_from_sources(sources);
        assert_eq!(offers.len(), 1);
        assert_eq!(offers[0].resolution, Some(1080));
        assert!(offers.iter().all(|offer| !offer.url.contains("premium")));
    }

    #[test]
    fn movie_work_kind_is_derived_from_the_provider_record() {
        let movie = r#"<script type="application/ld+json">{"@type":"Movie","name":"Example Movie"}</script>"#;
        assert_eq!(media_kind_from_page(movie), MediaKind::Movie);
    }
}

#[cfg(test)]
mod player_page_outage_tests {
    use super::player_page_outage;

    #[test]
    fn outages_are_reported_and_refusals_go_to_the_browser_capture() {
        assert!(player_page_outage("HTTP 503 Service Unavailable"));
        assert!(player_page_outage("HTTP 429 Too Many Requests"));
        assert!(player_page_outage("error sending request for url (https://vid3rb.com/player)"));
        assert!(player_page_outage("Provider 'anime3rb' is temporarily unavailable (circuit open)"));
        assert!(!player_page_outage("HTTP 403 Forbidden"));
        assert!(!player_page_outage("HTTP 404 Not Found"));
        // A 503 browser check goes to the capture window, which can pass it.
        assert!(!player_page_outage("Cloudflare browser check (HTTP 503 Service Unavailable)"));
    }
}

#[cfg(test)]
mod image_bytes_tests {
    use super::frame_image_bytes;

    #[test]
    fn frames_the_mime_type_before_the_image() {
        let framed = frame_image_bytes("image/webp", vec![1, 2, 3]);
        assert_eq!(framed[0] as usize, "image/webp".len());
        assert_eq!(&framed[1..11], b"image/webp");
        assert_eq!(&framed[11..], &[1, 2, 3]);
        let long = "image/".to_string() + &"x".repeat(300);
        assert_eq!(&frame_image_bytes(&long, vec![9])[1..11], b"image/jpeg");
    }
}

#[cfg(test)]
mod kept_answer_tests {
    use super::*;

    #[test]
    fn the_page_names_a_request_the_same_way_the_command_does() {
        let asked: CatalogRequest = serde_json::from_str(
            r#"{"kind":"browse","provider":"anime3rb","genre":null,"catalogType":"movie","sortValue":null,"ascending":null}"#,
        )
        .unwrap();
        let kept = CatalogRequest::Browse {
            provider: Some("anime3rb".into()),
            genre: None,
            catalog_type: Some("movie".into()),
            sort_value: None,
            ascending: None,
        };
        assert_eq!(asked.key(), kept.key());
        assert_ne!(kept.key(), CatalogRequest::Home { provider: Some("anime3rb".into()) }.key());
        let filters: CatalogRequest = serde_json::from_str(r#"{"kind":"browseFilters","provider":"cno"}"#).unwrap();
        assert!(matches!(filters, CatalogRequest::BrowseFilters { provider: Some(id) } if id == "cno"));
    }

    #[test]
    fn kept_answers_stay_in_their_places() {
        let kept = |body: &str| disk_cache::Kept { body: body.into(), age: Duration::from_millis(1500) };
        let json = kept_answers_json(&[Some(kept(r#"{"rails":[]}"#)), None]);
        let value: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value, serde_json::json!([{ "age": 1500, "value": { "rails": [] } }, null]));
        assert_eq!(kept_answers_json(&[]), "[]");
    }

    #[test]
    fn a_framed_image_turns_into_a_data_url() {
        let framed = frame_image_bytes("image/png", vec![1, 2, 3]);
        assert_eq!(framed_data_url(&framed).as_deref(), Some("data:image/png;base64,AQID"));
        assert_eq!(framed_data_url(&[200, b'i']), None);
        assert_eq!(framed_data_url(&[]), None);
    }

    #[tokio::test]
    async fn callers_at_the_same_moment_share_one_answer() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let shared = Shared::<usize>::new();
        let asked = AtomicUsize::new(0);
        let load = || async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Ok(asked.fetch_add(1, Ordering::SeqCst) + 1)
        };
        let minute = Duration::from_secs(60);
        let (first, second) = tokio::join!(shared.get(minute, load()), shared.get(minute, load()));
        assert_eq!((*first.unwrap(), *second.unwrap()), (1, 1));
        assert_eq!(*shared.get(minute, load()).await.unwrap(), 1);
        assert_eq!(*shared.get(Duration::ZERO, load()).await.unwrap(), 2);
        shared.forget().await;
        assert_eq!(*shared.get(minute, load()).await.unwrap(), 3);
    }

    #[tokio::test]
    async fn a_shared_failure_is_not_kept() {
        let shared = Shared::<usize>::new();
        let minute = Duration::from_secs(60);
        let fail = || async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Err("HTTP 503".to_owned())
        };
        let (first, second) = tokio::join!(shared.get(minute, fail()), shared.get(minute, async { Ok(9) }));
        // The second was waiting while the first failed, so it doesn't ask too.
        assert!(first.is_err() && second.is_err());
        assert_eq!(*shared.get(minute, async { Ok(1) }).await.unwrap(), 1);
    }
}
