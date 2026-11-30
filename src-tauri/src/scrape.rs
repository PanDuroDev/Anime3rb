use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE: &str = "https://anime3rb.com";
const IMAGE_MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Serialize, Clone, Debug)]
pub struct Card {
    pub name: String,
    pub url: String,
    pub image: String,
    pub episode: Option<u32>,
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

#[derive(Serialize)]
pub struct Episode {
    pub number: u32,
    pub name: String,
    pub url: String,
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
pub struct Anime {
    pub name: String,
    pub url: String,
    pub image: String,
    pub description: String,
    pub genres: Vec<String>,
    pub episodes: Vec<Episode>,
}

#[derive(Serialize)]
pub struct Source {
    pub label: String,
    pub res: Option<u32>,
    pub premium: bool,
    pub src: String,
}

#[derive(Serialize)]
pub struct EpisodeData {
    pub sources: Vec<Source>,
    pub poster: String,
    pub thumbs: String,
    pub thumbnail_page: String,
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
static SCRAPER_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static EPISODE_ARTWORK_SEMAPHORE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
static KITSU_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static ANIZIP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static FILLER_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static NOGITSU_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static NOGITSU_RATE_LOCK: OnceLock<tokio::sync::Mutex<Option<Instant>>> = OnceLock::new();

const KITSU_API: &str = "https://kitsu.io/api/edge";
const ANIZIP_API: &str = "https://api.ani.zip";
const NOGITSU_API: &str = "https://api.nogitsu.com/v1";
const ARTWORK_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const KITSU_PAGE_SIZE: u32 = 20;
const NOGITSU_PAGE_SIZE: u32 = 24;
const NOGITSU_MIN_REQUEST_INTERVAL: Duration = Duration::from_millis(650);

fn artwork_cache_get(key: &str) -> Option<String> {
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
}

fn artwork_cache_put(key: String, value: String) {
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
                expires_at: now + ARTWORK_CACHE_TTL,
            },
        );
    }
}

fn kitsu_client() -> &'static reqwest::Client {
    KITSU_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.5")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

async fn kitsu_json(url: &str) -> Result<Value, String> {
    let mut last_error = String::from("Kitsu API request failed");
    for attempt in 0..3 {
        let response = match kitsu_client()
            .get(url)
            .header(reqwest::header::ACCEPT, "application/vnd.api+json")
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (1 << attempt))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status.as_u16() == 429 {
            last_error = "Kitsu rate limit reached (HTTP 429)".to_string();
            if attempt < 2 {
                let retry_after = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .unwrap_or(1)
                    .clamp(1, 30);
                tokio::time::sleep(Duration::from_secs(retry_after)).await;
                continue;
            }
            break;
        }

        if status.is_server_error() && attempt < 2 {
            last_error = format!("Kitsu API returned HTTP {status}");
            tokio::time::sleep(Duration::from_millis(300 * (1 << attempt))).await;
            continue;
        }

        let response = response.error_for_status().map_err(|error| error.to_string())?;
        return response
            .json::<Value>()
            .await
            .map_err(|error| format!("Invalid Kitsu API response: {error}"));
    }

    Err(last_error)
}

fn normalize_kitsu_title(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn kitsu_match_score(item: &Value, wanted_name: &str, wanted_slug: &str) -> u8 {
    let attributes = match item.get("attributes") {
        Some(attributes) => attributes,
        None => return 0,
    };
    let slug = s(attributes.get("slug"));
    if !wanted_slug.is_empty() && normalize_kitsu_title(&slug) == wanted_slug {
        return 3;
    }

    let canonical = s(attributes.get("canonicalTitle"));
    if !wanted_name.is_empty() && normalize_kitsu_title(&canonical) == wanted_name {
        return 2;
    }

    attributes
        .get("titles")
        .and_then(Value::as_object)
        .map(|titles| {
            titles
                .values()
                .filter_map(Value::as_str)
                .any(|title| normalize_kitsu_title(title) == wanted_name)
        })
        .unwrap_or(false)
        .then_some(2)
        .unwrap_or(0)
}

fn valid_kitsu_image_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && matches!(url.host_str(), Some("media.kitsu.app" | "media.kitsu.io"))
}

fn kitsu_episode_page_offset(episode_number: u32) -> u32 {
    episode_number.saturating_sub(1) / KITSU_PAGE_SIZE * KITSU_PAGE_SIZE
}

fn valid_anime3rb_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
}

fn valid_anime3rb_url(url: &reqwest::Url, route: &str) -> bool {
    matches!(url.scheme(), "https")
        && matches!(url.host_str(), Some("anime3rb.com" | "www.anime3rb.com"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && url
            .path()
            .strip_prefix(route)
            .is_some_and(valid_anime3rb_slug)
}

fn anime3rb_title_slug(anime_url: &str) -> Result<String, String> {
    let parsed = reqwest::Url::parse(anime_url).map_err(|error| error.to_string())?;
    if !valid_anime3rb_url(&parsed, "/titles/") {
        return Err("Unsupported anime page URL".to_string());
    }
    Ok(parsed.path().trim_start_matches("/titles/").to_string())
}

fn valid_anime3rb_episode_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };

    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("anime3rb.com" | "www.anime3rb.com"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
    {
        return false;
    }

    let Some(route) = url.path().strip_prefix("/episode/") else {
        return false;
    };
    let segments: Vec<_> = route.split('/').collect();

    // The live site uses /episode/{anime-slug}/{episode-number}.
    // Single-segment legacy-looking URLs redirect to the homepage and are not valid episodes.
    match segments.as_slice() {
        [anime_slug, episode_number] => {
            valid_anime3rb_slug(anime_slug)
                && !episode_number.is_empty()
                && episode_number.chars().all(|character| character.is_ascii_digit())
                && episode_number
                    .parse::<u32>()
                    .map(|number| number > 0)
                    .unwrap_or(false)
        }
        _ => false,
    }
}

fn valid_vid3rb_player_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    let host = url.host_str().unwrap_or_default();
    let path = url.path();
    let supported_path = ["/player", "/embed"].iter().any(|prefix| {
        let prefix = *prefix;
        path == prefix
            || path
                .strip_prefix(prefix)
                .is_some_and(|suffix| suffix.starts_with('/'))
    });
    url.scheme() == "https"
        && (host == "vid3rb.com" || host.ends_with(".vid3rb.com"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && supported_path
}

fn valid_vid3rb_thumbnail_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("thumbnails.vid3rb.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && url.path().starts_with('/')
        && url.path().ends_with("/thumbnails.vtt")
}

fn valid_anime3rb_image_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("images.anime3rb.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
}

/// Video hosts are provider/CDN controlled and can change independently of Anime3rb.
/// Keep the native boundary strict about transport and URL authority without pinning
/// playback to one provider hostname.
fn valid_video_source_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    // URL parsers may retain brackets around IPv6 literals and accept a trailing
    // DNS dot. Normalize both before rejecting local names and IP-literal hosts.
    let host = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host)
        .trim_end_matches('.');
    let local_suffixes = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && !host.eq_ignore_ascii_case("localhost")
        && !local_suffixes.iter().any(|suffix| host.ends_with(suffix))
        && host.parse::<std::net::IpAddr>().is_err()
        && host.split('.').count() >= 2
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
    let payload = kitsu_json(&endpoint).await?;
    let records = payload
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "Kitsu returned no anime results".to_string())?;

    let best = records
        .iter()
        .map(|record| (kitsu_match_score(record, &wanted_name, &wanted_slug), record))
        .filter(|(score, _)| *score > 0)
        .max_by_key(|(score, _)| *score)
        .map(|(_, record)| s(record.get("id")))
        .filter(|id| !id.is_empty());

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

fn parse_kitsu_episode_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    if let Some(records) = payload.get("data").and_then(Value::as_array) {
        for record in records {
            let Some(attributes) = record.get("attributes") else {
                continue;
            };
            let number = attributes
                .get("number")
                .and_then(Value::as_u64)
                .or_else(|| attributes.get("relativeNumber").and_then(Value::as_u64))
                .and_then(|number| u32::try_from(number).ok());
            let image = attributes
                .pointer("/thumbnail/original")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if let Some(number) = number {
                if !image.is_empty() && valid_kitsu_image_url(image) {
                    images.insert(number, image.to_string());
                }
            }
        }
    }
    images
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
    let payload = kitsu_json(&endpoint).await?;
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


#[derive(Serialize, Deserialize, Clone, Debug)]
struct FillerSourceRecord {
    status: String,
    #[serde(default)]
    source_count: Option<u32>,
    #[serde(default)]
    note: Option<String>,
}

const ANIFILLERPEDIA_API: &str = "https://anifillerpedia.wiki/api/v1";
const FILLERLISTS_API: &str = "https://fillerlists.com/api/v1";

fn filler_client() -> &'static reqwest::Client {
    FILLER_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.8 (episode filler metadata)")
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

async fn filler_json(url: &str) -> Result<Value, String> {
    let response = filler_client()
        .get(url)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?;
    response
        .json::<Value>()
        .await
        .map_err(|error| format!("Invalid filler metadata response: {error}"))
}

fn json_records(payload: &Value) -> Option<&Vec<Value>> {
    payload
        .as_array()
        .or_else(|| payload.get("items").and_then(Value::as_array))
}

fn json_id(value: Option<&Value>) -> Option<String> {
    value.and_then(|item| {
        item.as_u64()
            .map(|number| number.to_string())
            .or_else(|| item.as_str().map(str::to_string))
    })
}

fn normalized_filler_status(value: &str) -> Option<String> {
    match value.trim().to_ascii_lowercase().as_str() {
        "filler" => Some("filler".to_string()),
        "mixed" => Some("mixed".to_string()),
        "anime-canon" => Some("anime-canon".to_string()),
        "canon" => Some("canon".to_string()),
        _ => None,
    }
}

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
    let payload = filler_json(&search_url).await?;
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
    let payload = filler_json(&episodes_url).await?;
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
    let payload = filler_json(&url).await?;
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
    let payload = filler_json(&lookup_url).await?;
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
    let payload = filler_json(&data_url).await?;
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

fn combine_filler_records(
    anifillerpedia: Option<&FillerSourceRecord>,
    fillerlists: Option<&FillerSourceRecord>,
) -> Option<FillerInfo> {
    let (status, sources, note, source_count) = match (anifillerpedia, fillerlists) {
        (Some(first), Some(second)) if first.status == second.status => (
            first.status.clone(),
            vec!["AniFillerPedia".to_string(), "FillerLists".to_string()],
            first.note.clone(),
            first.source_count,
        ),
        (Some(first), Some(second)) => (
            "disputed".to_string(),
            vec!["AniFillerPedia".to_string(), "FillerLists".to_string()],
            Some(format!(
                "AniFillerPedia: {}; FillerLists: {}",
                first.status, second.status
            )),
            first.source_count,
        ),
        (Some(record), None) => (
            record.status.clone(),
            vec!["AniFillerPedia".to_string()],
            record.note.clone(),
            record.source_count,
        ),
        (None, Some(record)) => (
            record.status.clone(),
            vec!["FillerLists".to_string()],
            None,
            None,
        ),
        (None, None) => return None,
    };

    Some(FillerInfo {
        status,
        sources,
        source_count,
        note,
    })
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

fn valid_episode_artwork_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    matches!(
        url.host_str(),
        Some(
            "media.kitsu.app"
                | "media.kitsu.io"
                | "artworks.thetvdb.com"
                | "image.tmdb.org"
                | "cdn.anidb.net"
                | "cdn.nogitsu.com"
        )
    )
}

fn parse_anizip_episode_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    let Some(episodes) = payload.get("episodes").and_then(Value::as_object) else {
        return images;
    };

    for (key, episode) in episodes {
        let number = episode
            .get("absoluteEpisodeNumber")
            .and_then(Value::as_u64)
            .or_else(|| key.parse::<u64>().ok())
            .or_else(|| episode.get("episodeNumber").and_then(Value::as_u64))
            .and_then(|number| u32::try_from(number).ok());
        let image = s(episode.get("image"));
        if let Some(number) = number {
            if number > 0 && !image.is_empty() && valid_episode_artwork_url(&image) {
                images.insert(number, image);
            }
        }
    }
    images
}

async fn anizip_episode_images(anilist_id: &str) -> Result<HashMap<u32, String>, String> {
    let cache_key = format!("anizip-episodes:{anilist_id}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if let Ok(images) = serde_json::from_str::<HashMap<u32, String>>(&cached) {
            return Ok(images);
        }
    }

    let endpoint = format!("{ANIZIP_API}/mappings?anilist_id={anilist_id}");
    let response = ANIZIP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("Anime3rb/0.1.5")
                .build()
                .unwrap_or_else(|_| reqwest::Client::new())
        })
        .get(&endpoint)
        .send()
        .await
        .map_err(|error| format!("AniZip request failed: {error}"))?;

    if response.status().as_u16() == 404 {
        artwork_cache_put(cache_key, "{}".to_string());
        return Ok(HashMap::new());
    }
    if response.status().as_u16() == 429 {
        let delay = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(2)
            .clamp(1, 30);
        tokio::time::sleep(Duration::from_secs(delay)).await;
        return Err("AniZip rate limit reached (HTTP 429)".to_string());
    }

    let response = response.error_for_status().map_err(|error| error.to_string())?;
    let payload = response
        .json::<Value>()
        .await
        .map_err(|error| format!("Invalid AniZip response: {error}"))?;
    let images = parse_anizip_episode_images(&payload);
    if let Ok(serialized) = serde_json::to_string(&images) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(images)
}

fn normalize_artwork_title(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn nogitsu_match_score(item: &Value, wanted_name: &str, wanted_slug: &str) -> u8 {
    let slug = s(item.get("slug"));
    if !wanted_slug.is_empty() && normalize_artwork_title(&slug) == wanted_slug {
        return 3;
    }

    ["title", "romanizedTitle", "nativeTitle"]
        .iter()
        .map(|field| s(item.get(*field)))
        .any(|title| !wanted_name.is_empty() && normalize_artwork_title(&title) == wanted_name)
        .then_some(2)
        .unwrap_or(0)
}

async fn wait_for_nogitsu_slot() {
    let limiter = NOGITSU_RATE_LOCK.get_or_init(|| tokio::sync::Mutex::new(None));
    let mut last_request = limiter.lock().await;
    if let Some(previous) = *last_request {
        let elapsed = previous.elapsed();
        if elapsed < NOGITSU_MIN_REQUEST_INTERVAL {
            tokio::time::sleep(NOGITSU_MIN_REQUEST_INTERVAL - elapsed).await;
        }
    }
    *last_request = Some(Instant::now());
}

async fn nogitsu_json(url: &str) -> Result<Value, String> {
    let client = NOGITSU_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Anime3rb/0.1.5 (episode artwork)")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    });

    let mut last_error = String::from("Nogitsu API request failed");
    for attempt in 0..3 {
        wait_for_nogitsu_slot().await;
        let response = match client.get(url).send().await {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status.as_u16() == 429 {
            last_error = "Nogitsu rate limit reached (HTTP 429)".to_string();
            if attempt < 2 {
                let delay = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .or_else(|| {
                        response
                            .headers()
                            .get("RateLimit-Reset")
                            .and_then(|value| value.to_str().ok())
                            .and_then(|value| value.parse::<u64>().ok())
                    })
                    .unwrap_or(2)
                    .clamp(1, 60);
                tokio::time::sleep(Duration::from_secs(delay)).await;
                continue;
            }
            break;
        }

        if status.is_server_error() && attempt < 2 {
            last_error = format!("Nogitsu API returned HTTP {status}");
            tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
            continue;
        }

        let response = response.error_for_status().map_err(|error| error.to_string())?;
        return response
            .json::<Value>()
            .await
            .map_err(|error| format!("Invalid Nogitsu response: {error}"));
    }
    Err(last_error)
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
    let payload = nogitsu_json(&endpoint).await?;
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

fn parse_nogitsu_unit_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    if let Some(items) = payload.get("items").and_then(Value::as_array) {
        for item in items {
            let number = item
                .get("number")
                .and_then(Value::as_u64)
                .and_then(|number| u32::try_from(number).ok());
            let image = s(item.pointer("/image/url"));
            let trusted = reqwest::Url::parse(&image)
                .map(|url| {
                    url.scheme() == "https" && url.host_str() == Some("cdn.nogitsu.com")
                })
                .unwrap_or(false);
            if let Some(number) = number {
                if number > 0 && !image.is_empty() && trusted {
                    images.insert(number, image);
                }
            }
        }
    }
    images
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
    let payload = nogitsu_json(&endpoint).await?;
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
    let payload = kitsu_json(&endpoint).await?;
    let images = parse_kitsu_episode_images(&payload);

    if let Ok(serialized) = serde_json::to_string(&images) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(images)
}

fn is_premium_source(item: &Value) -> bool {
    let premium_flag = item
        .get("premium")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let premium_label = item
        .get("label")
        .and_then(Value::as_str)
        .map(|label| {
            label
                .split(|character: char| !character.is_ascii_alphanumeric())
                .any(|part| part.eq_ignore_ascii_case("premium"))
        })
        .unwrap_or(false);

    premium_flag || premium_label
}

#[tauri::command]
pub async fn episode_catalog_thumbnail(
    anime_url: String,
    anime_name: String,
    episode_number: u32,
) -> Result<String, String> {
    if episode_number == 0 {
        return Ok(String::new());
    }

    // One shared permit prevents scroll bursts from multiplying metadata API traffic.
    let semaphore = Arc::clone(
        EPISODE_ARTWORK_SEMAPHORE.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1))),
    );
    let _permit = semaphore
        .acquire_owned()
        .await
        .map_err(|error| error.to_string())?;

    // 1) Kitsu: public episode thumbnails, fetched 20 at a time.
    if let Ok(kitsu_id) = resolve_kitsu_anime_id(&anime_url, &anime_name).await {
        if let Ok(images) = kitsu_episode_page(&kitsu_id, episode_number).await {
            if let Some(image) = images.get(&episode_number) {
                return Ok(image.clone());
            }
        }

        // 2) AniZip: one cached AniList mapping supplies episode stills from TVDB/AniDB.
        if let Ok(anilist_id) = resolve_kitsu_anilist_id(&kitsu_id).await {
            if let Ok(images) = anizip_episode_images(&anilist_id).await {
                if let Some(image) = images.get(&episode_number) {
                    return Ok(image.clone());
                }
            }
        }
    }

    // 3) Nogitsu: aggregate stills from independent providers such as TVDB and TMDB.
    if let Ok(work_id) = resolve_nogitsu_work_id(&anime_url, &anime_name).await {
        if let Ok(images) = nogitsu_episode_page(&work_id, episode_number).await {
            if let Some(image) = images.get(&episode_number) {
                return Ok(image.clone());
            }
        }
    }

    // Keep the placeholder when every provider lacks a still. Never query Anime3rb here.
    Ok(String::new())
}

fn thumbnail_data(page: &str) -> ThumbnailData {
    let poster = regex::Regex::new(r#"https://thumbnails\.vid3rb\.com/[^'"\\]+/thumbnail\.001\.jpeg"#).unwrap();
    let thumbs = regex::Regex::new(r#"https://thumbnails\.vid3rb\.com/[^'"\\]+/thumbnails\.vtt"#).unwrap();
    ThumbnailData {
        poster: poster.find(page).map(|m| m.as_str().to_string()).unwrap_or_default(),
        thumbs: thumbs.find(page).map(|m| m.as_str().to_string()).unwrap_or_default(),
    }
}

fn scraper_client() -> &'static reqwest::Client {
    SCRAPER_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(UA)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

async fn get(url: &str) -> Result<String, String> {
    let client = scraper_client();
    // The CDN occasionally drops a connection; one retry is enough.
    let mut last = String::new();
    for _ in 0..2 {
        match client
            .get(url)
            .timeout(Duration::from_secs(20))
            .header("accept-language", "ar,en;q=0.8")
            .header("referer", BASE)
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => return res.text().await.map_err(|e| e.to_string()),
            Ok(res) => last = format!("HTTP {}", res.status()),
            Err(err) => last = err.to_string(),
        }
    }
    Err(last)
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Every page carries its content as schema.org JSON-LD, so no HTML parsing is needed.
fn ld_nodes(html: &str) -> Vec<Value> {
    let re = regex::Regex::new(r#"(?s)<script type="application/ld\+json">(.*?)</script>"#).unwrap();
    let mut nodes = Vec::new();
    for cap in re.captures_iter(html) {
        let Ok(value) = serde_json::from_str::<Value>(&cap[1]) else { continue };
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

fn source_metadata_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.trim().to_string(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

fn source_resolution(value: Option<&Value>) -> Option<u32> {
    let resolution = match value {
        Some(Value::Number(number)) => number.as_u64().or_else(|| {
            let number = number.as_f64()?;
            (number.is_finite() && number > 0.0 && number.fract() == 0.0)
                .then_some(number as u64)
        }),
        Some(Value::String(text)) => {
            let text = text.trim();
            let digits = text
                .strip_suffix('p')
                .or_else(|| text.strip_suffix('P'))
                .unwrap_or(text)
                .trim();
            if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
                None
            } else {
                digits.parse::<u64>().ok()
            }
        }
        _ => None,
    }?;

    let resolution = u32::try_from(resolution).ok()?;
    (resolution > 0).then_some(resolution)
}

fn source_label(value: Option<&Value>, resolution: Option<u32>) -> String {
    let label = source_metadata_text(value);
    if !label.is_empty() {
        return label;
    }

    resolution
        .map(|value| format!("{}p", value))
        .unwrap_or_else(|| "Unknown quality".to_string())
}

fn normalize_source(item: &Value) -> Option<Source> {
    let src = s(item.get("src"));
    if src.is_empty() {
        return None;
    }

    let resolution = source_resolution(item.get("res"));
    Some(Source {
        label: source_label(item.get("label"), resolution),
        res: resolution,
        premium: item.get("premium").and_then(Value::as_bool).unwrap_or(false),
        src,
    })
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

#[tauri::command]
pub async fn home() -> Result<Home, String> {
    let html = get(&format!("{BASE}/")).await?;
    let lists: Vec<Value> = ld_nodes(&html)
        .into_iter()
        .filter(|node| node.get("@type").and_then(Value::as_str) == Some("ItemList"))
        .collect();

    let mut episodes = lists
        .iter()
        .max_by_key(|list| list_items(list).len())
        .map(list_items)
        .unwrap_or_default();
    episodes.truncate(30);

    // Keep the latest-episodes rail usable even if one or more catalog pages fail.
    let catalog = load_home_catalog_pages(browse_page).await;
    build_home(episodes, catalog)
}

/// Posters only load from a page whose referer is anime3rb itself, so the webview proxies them.
/// Fetch the thumbnail WebVTT through Rust so the player is not blocked by CDN CORS rules.
#[tauri::command]
pub async fn thumbnail_info(url: String) -> Result<ThumbnailData, String> {
    if !valid_vid3rb_player_url(&url) {
        return Err("Unsupported player page URL".to_string());
    }

    let mut latest = ThumbnailData { poster: String::new(), thumbs: String::new() };
    let mut last_error = String::from("Thumbnail metadata was not available");
    for _ in 0..3 {
        match get(&url).await {
            Ok(page) => {
                latest = thumbnail_data(&page);
                if !latest.thumbs.is_empty() {
                    return Ok(latest);
                }
            }
            Err(error) => last_error = error,
        }
    }

    if !latest.poster.is_empty() || !latest.thumbs.is_empty() {
        Ok(latest)
    } else {
        Err(last_error)
    }
}

#[tauri::command]
pub async fn thumbnail_vtt(url: String) -> Result<String, String> {
    if !valid_vid3rb_thumbnail_url(&url) {
        return Err("Unsupported thumbnail URL".to_string());
    }
    get(&url).await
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

#[tauri::command]
pub async fn image(url: String) -> Result<String, String> {
    if !valid_anime3rb_image_url(&url) {
        return Err("Unsupported image URL".to_string());
    }
    let mut res = scraper_client()
        .get(&url)
        .timeout(Duration::from_secs(15))
        .header("referer", BASE)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    validate_image_content_length(res.content_length())?;

    let mime = res
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    if !mime.to_ascii_lowercase().starts_with("image/") {
        return Err(format!("Unexpected image content type: {mime}"));
    }

    // Count each chunk before appending it, so absent or inaccurate Content-Length
    // headers cannot bypass the response-size limit.
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        append_limited_image_chunk(&mut bytes, &chunk)?;
    }
    if bytes.is_empty() {
        return Err("The image response was empty".to_string());
    }

    use base64::Engine;
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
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

#[tauri::command]
pub async fn browse(page: u32) -> Result<Vec<Card>, String> {
    browse_page(page).await
}

/// The catalog is paginated server-side at 20 titles per page; an empty page means the end.
async fn browse_page(page: u32) -> Result<Vec<Card>, String> {
    let html = get(&format!("{BASE}/titles/list?page={page}")).await?;
    for node in ld_nodes(&html) {
        if node.get("@type").and_then(Value::as_str) == Some("CollectionPage") {
            if let Some(list) = node.get("mainEntity") {
                return Ok(list_items(list));
            }
        }
    }
    Ok(Vec::new())
}

/// The site's `?q=` is ignored server-side: search is a Livewire component, so the query is
/// pushed through its update endpoint with the snapshot taken from the catalog page.
#[tauri::command]
pub async fn search(query: String) -> Result<Vec<Card>, String> {
    let client = scraper_client();
    let res = client
        .get(format!("{BASE}/titles/list"))
        .timeout(Duration::from_secs(30))
        .header("accept-language", "ar,en;q=0.8")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }

    let mut cookies = Vec::new();
    let mut xsrf = String::new();
    for value in res.headers().get_all(reqwest::header::SET_COOKIE) {
        let Ok(raw) = value.to_str() else { continue };
        let Some(pair) = raw.split(';').next() else { continue };
        cookies.push(pair.to_string());
        if let Some(token) = pair.strip_prefix("XSRF-TOKEN=") {
            xsrf = urlencoding::decode(token).map(|v| v.into_owned()).unwrap_or_else(|_| token.to_string());
        }
    }

    let html = res.text().await.map_err(|e| e.to_string())?;
    let csrf = regex::Regex::new(r#"name="csrf-token" content="([^"]+)""#)
        .unwrap()
        .captures(&html)
        .and_then(|cap| cap.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_default();
    let snapshot = regex::Regex::new(r#"wire:snapshot="([^"]*)""#)
        .unwrap()
        .captures_iter(&html)
        .map(|cap| unescape(&cap[1]))
        .find(|value| value.contains(r#""name":"search""#))
        .ok_or_else(|| "Search component not found".to_string())?;
    let endpoint = regex::Regex::new(r"livewire-[a-z0-9]+/update")
        .unwrap()
        .find(&html)
        .map(|m| m.as_str().to_string())
        .ok_or_else(|| "Search endpoint not found".to_string())?;

    let payload = serde_json::json!({
        "_token": csrf,
        "components": [{
            "snapshot": snapshot,
            "updates": { "query": query, "ready": true },
            "calls": [{ "path": "", "method": "$refresh", "params": [] }]
        }]
    });
    let res = client
        .post(format!("{BASE}/{endpoint}"))
        .header("accept-language", "ar,en;q=0.8")
        .header("x-livewire", "1")
        .header("x-csrf-token", &csrf)
        .header("x-xsrf-token", &xsrf)
        .header("cookie", cookies.join("; "))
        .header("referer", format!("{BASE}/titles/list"))
        .header("origin", BASE)
        .json(&payload)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    let html = body
        .pointer("/components/0/effects/html")
        .and_then(Value::as_str)
        .unwrap_or_default();

    let card = regex::Regex::new(
        r#"(?s)<a\s+href="https://anime3rb\.com/titles/([^"]+)"[^>]*>\s*<img\s+src="([^"]+)"[^>]*>\s*<div[^>]*>\s*<h4[^>]*>([^<]*)</h4>"#,
    )
    .unwrap();
    Ok(card
        .captures_iter(html)
        .map(|cap| Card {
            name: unescape(&cap[3]).trim().to_string(),
            url: format!("{BASE}/titles/{}", &cap[1]),
            image: unescape(&cap[2]),
            episode: None,
        })
        .collect())
}

#[tauri::command]
pub async fn anime(url: String) -> Result<Anime, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|error| error.to_string())?;
    if !valid_anime3rb_url(&parsed, "/titles/") {
        return Err("Unsupported anime page URL".to_string());
    }
    let html = get(&url).await?;
    let series = ld_nodes(&html)
        .into_iter()
        .find(|node| node.get("@type").and_then(Value::as_str) == Some("TVSeries"))
        .ok_or_else(|| "No series data on this page".to_string())?;

    let mut episodes: Vec<Episode> = series
        .get("episode")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .map(|item| Episode {
                    number: s(item.get("episodeNumber")).parse().unwrap_or_default(),
                    name: s(item.get("name")),
                    url: s(item.get("url")),
                })
                .collect()
        })
        .unwrap_or_default();
    episodes.sort_by_key(|episode| episode.number);

    Ok(Anime {
        name: s(series.get("name")),
        url: url.clone(),
        image: image_url(series.get("image")),
        description: s(series.get("description")),
        genres: series
            .get("genre")
            .and_then(Value::as_array)
            .map(|items| items.iter().map(|g| s(Some(g))).collect())
            .unwrap_or_default(),
        episodes,
    })
}

#[tauri::command]
pub async fn filler_classifications(
    anime_url: String,
    anime_name: String,
) -> Result<HashMap<u32, FillerInfo>, String> {
    Ok(anime_filler_classifications(&anime_url, &anime_name).await)
}
fn extract_episode_player_url(html: &str) -> Option<String> {
    // Episode markup may contain a plain JSON object or a JSON-escaped object.
    // Match an optional escape before JSON quote delimiters, then normalize escaped
    // slashes before applying the strict Vid3rb URL validator.
    let player = regex::Regex::new(
        r#"\\?"video_url\\?"\s*:\s*\\?"(https:[^"]+)"#,
    )
    .ok()?;
    player
        .captures(html)
        .and_then(|cap| cap.get(1))
        .map(|value| value.as_str().replace('\\', ""))
        .filter(|url| valid_vid3rb_player_url(url))
}

#[tauri::command]
pub async fn episode(app: AppHandle, url: String) -> Result<EpisodeData, String> {
    if !valid_anime3rb_episode_url(&url) {
        return Err("Unsupported episode page URL".to_string());
    }
    let html = unescape(&get(&url).await?);
    let player_url = extract_episode_player_url(&html)
        .ok_or_else(|| "This episode has no player".to_string())?;

    // Some player responses already contain the populated source array. Use it first to
    // avoid opening a capture WebView when the server-rendered page has everything we need.
    let page = get(&player_url).await.unwrap_or_default();
    let parsed = match extract_video_sources_from_page(&page) {
        Some(sources) => sources,
        None => browser_sources(&app, &player_url).await?,
    };
    let sources = parsed.iter().filter_map(normalize_source).collect();

    let thumbnails = thumbnail_data(&page);

    Ok(EpisodeData {
        sources,
        poster: thumbnails.poster,
        thumbs: thumbnails.thumbs,
        thumbnail_page: player_url,
    })
}

/// The player page asks Cloudflare for a Turnstile token before it requests the sources, so a
/// plain HTTP client gets nothing. A hidden webview runs the real challenge and its XHR is
/// forwarded to a loopback listener started here.
static WINDOW_ID: AtomicU64 = AtomicU64::new(0);

const SOURCE_HOOK: &str = r#"(function () {
  // Initialization scripts can run in subframes on some WebView implementations.
  // Restrict the capture hook to the approved HTTPS Vid3rb player route.
  var frameHost = (location.hostname || "").toLowerCase();
  var framePath = location.pathname || "";
  var trustedFrameHost = frameHost === "vid3rb.com" || frameHost.endsWith(".vid3rb.com");
  var trustedPlayerPath = ["/player", "/embed"].some(function (prefix) {
    return framePath === prefix || framePath.indexOf(prefix + "/") === 0;
  });
  if (location.protocol !== "https:" ||
      (location.port && location.port !== "443") ||
      !trustedFrameHost || !trustedPlayerPath) return;

  var captured = false;
  var sending = false;
  var activeBody = null;
  var pendingBody = null;
  var queuedBodies = [];
  var rejectedBodies = [];
  var visible = __VISIBLE__;

  function wasRejectedBody(text) {
    return rejectedBodies.indexOf(text) !== -1;
  }

  function markRejectedBody(text) {
    if (wasRejectedBody(text)) return;
    rejectedBodies.push(text);
    if (rejectedBodies.length > 16) rejectedBodies.shift();
  }
  var androidRuntime = /Android/i.test(navigator.userAgent || "");

  function loopbackPermission() {
    if (!navigator.permissions || !navigator.permissions.query) {
      return Promise.resolve("unsupported");
    }
    return navigator.permissions.query({ name: "loopback-network" })
      .then(function (status) { return status.state; })
      // Older WebViews do not know this permission name; there is no LNA gate to wait for.
      .catch(function () { return "unsupported"; });
  }

  function send(text) {
    if (captured || !text || wasRejectedBody(text)) return;

    if (sending) {
      if (text !== activeBody && queuedBodies.indexOf(text) === -1) {
        queuedBodies.push(text);
      }
      return;
    }

    sending = true;
    activeBody = text;
    fetch("http://127.0.0.1:__PORT__/capture", {
      method: "POST",
      mode: "cors",
      cache: "no-store",
      targetAddressSpace: "loopback",
      body: text
    }).then(function (response) {
      if (response.status === 422) {
        // The native parser rejected this candidate. Keep the listener alive and try
        // the next response instead of treating any non-empty POST as a capture.
        sending = false;
        activeBody = null;
        markRejectedBody(text);
        if (pendingBody === text) pendingBody = null;

        var next = null;
        while (queuedBodies.length && !next) {
          var candidate = queuedBodies.shift();
          if (candidate && !wasRejectedBody(candidate)) next = candidate;
        }
        if (next) {
          send(next);
        } else if (!pendingBody) {
          showWaitingForValidResponse();
        }
        return;
      }

      if (!response.ok) {
        throw new Error("The local source-capture listener rejected the request");
      }

      captured = true;
      sending = false;
      activeBody = null;
      pendingBody = null;
      queuedBodies = [];
    }).catch(function () {
      sending = false;
      activeBody = null;
      pendingBody = text;
      if (visible) {
        if (androidRuntime) {
          loopbackPermission().then(function (permission) {
            showStatus(permission);
          });
        } else {
          showStatus("prompt");
        }
      }
    });
  }

  function isSources(url, method) {
    var requestMethod = String(method || "GET").toUpperCase();
    if (requestMethod !== "GET" && requestMethod !== "POST") return false;

    try {
      var candidate = new URL(String(url || ""), location.href);
      var host = (candidate.hostname || "").toLowerCase();
      var trustedHost = host === "vid3rb.com" || host.endsWith(".vid3rb.com");
      var path = (candidate.pathname || "").replace(/\/+$/, "");

      return candidate.protocol === "https:" &&
        (!candidate.port || candidate.port === "443") &&
        !candidate.username &&
        !candidate.password &&
        trustedHost &&
        /(?:^|\/)sources$/i.test(path);
    } catch (_) {
      return false;
    }
  }

  function sendResponse(status, body) {
    if (captured || status < 200 || status >= 300 || !body ||
        wasRejectedBody(body)) return;
    pendingBody = body;

    if (androidRuntime) {
      // Local Network Access wants the first loopback request to come from a user gesture
      // when the permission is still "prompt". The native listener validates the body
      // before it completes capture; rejected candidates leave this WebView listening.
      loopbackPermission().then(function (permission) {
        if (captured) return;
        if (permission === "granted" || permission === "unsupported") {
          send(body);
        } else if (visible) {
          showStatus(permission);
        }
      });
      return;
    }

    // Preserve the existing quiet capture path on desktop WebViews.
    send(body);
  }

  function showStatus(permission) {
    if (!visible || !document.body) return;
    var banner = document.getElementById("a3-checking");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "a3-checking";
      banner.dir = "rtl";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      banner.style.cssText =
        "position:fixed;top:12px;left:12px;z-index:2147483647;" +
        "display:flex;align-items:center;gap:10px;padding:9px 12px;" +
        "border:1px solid rgba(255,255,255,.18);border-radius:10px;" +
        "background:rgba(15,15,15,.94);color:#fff;" +
        "font:14px Segoe UI,Tahoma,sans-serif;box-shadow:0 4px 18px #0008;" +
        "pointer-events:auto";
      var label = document.createElement("span");
      label.id = "a3-checking-label";
      label.textContent = "جارٍ التحقق من مصدر الفيديو...";
      banner.appendChild(label);
      var button = document.createElement("button");
      button.id = "a3-checking-continue";
      button.type = "button";
      button.textContent = "متابعة";
      button.disabled = true;
      button.style.cssText =
        "border:0;border-radius:7px;padding:6px 10px;" +
        "background:#2563eb;color:#fff;font:inherit;cursor:pointer";
      button.addEventListener("click", function () {
        if (pendingBody) send(pendingBody);
      });
      banner.appendChild(button);
      document.body.appendChild(banner);
    }

    if (pendingBody) {
      var status = document.getElementById("a3-checking-label");
      var button = document.getElementById("a3-checking-continue");
      if (status) {
        status.textContent = permission === "denied"
          ? "الوصول المحلي محظور. فعّل إذن الشبكة المحلية من إعدادات الموقع."
          : "تم العثور على استجابة من المشغّل. اضغط للسماح بالتحقق منها.";
      }
      if (button) {
        button.disabled = false;
        button.textContent = permission === "denied" ? "حاول مجدداً" : "السماح والمتابعة";
      }
    }
  }

  function showWaitingForValidResponse() {
    if (!visible) return;
    var status = document.getElementById("a3-checking-label");
    var button = document.getElementById("a3-checking-continue");
    if (status) {
      status.textContent = "الاستجابة لم تتضمن مصدرًا صالحًا. جارٍ انتظار استجابة أخرى...";
    }
    if (button) {
      button.disabled = true;
      button.textContent = "بانتظار مصدر صالح";
    }
  }

  if (visible) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        showStatus("prompt");
      });
    } else {
      showStatus("prompt");
    }
  }

  var xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__a3url = url;
    this.__a3method = method;
    return xhrOpen.apply(this, arguments);
  };

  var xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    if (isSources(xhr.__a3url, xhr.__a3method)) {
      xhr.addEventListener("load", function () {
        sendResponse(xhr.status, xhr.responseText);
      });
    }
    return xhrSend.apply(this, arguments);
  };

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input) {
      var options = arguments[1];
      var url = typeof input === "string"
        ? input
        : input && input.url ? input.url : input;
      var method = options && options.method
        ? options.method
        : input && input.method ? input.method : "GET";
      var request = nativeFetch.apply(this, arguments);
      if (!isSources(url, method)) return request;
      return request.then(function (response) {
        response.clone().text().then(function (body) {
          sendResponse(response.status, body);
        }).catch(function () {});
        return response;
      });
    };
  }

  // The player writes its source array into a script inside player.ready(), so read it from
  // the rendered HTML; that works even when the request never passes through XHR/fetch.
  // Try the largest populated assignment first; the native parser decides whether it is playable.
  var checkInlineSources = function () {
    try {
      var html = document.documentElement.innerHTML;
      var pattern = /\bvideo_sources\s*=\s*\[/g;
      var best = null;
      var match;
      while ((match = pattern.exec(html))) {
        var start = match.index + match[0].length - 1;
        var depth = 0;
        var inString = false;
        var escaped = false;
        for (var i = start; i < html.length; i++) {
          var ch = html.charAt(i);
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') inString = true;
          else if (ch === "[") depth++;
          else if (ch === "]") {
            depth--;
            if (depth === 0) {
              try {
                var parsed = JSON.parse(html.slice(start, i + 1));
                if (parsed.length &&
                    parsed.some(function (item) {
                      return item && typeof item.src === "string" && item.src;
                    }) &&
                    (!best || parsed.length > best.length)) {
                  best = parsed;
                }
              } catch (e) {}
              break;
            }
          }
        }
      }
      if (best) sendResponse(200, JSON.stringify(best));
    } catch (e) {}
  };
  checkInlineSources();
  setInterval(checkInlineSources, 400);

  var checkExistingSources = function () {
    try {
      if (typeof video_sources !== "undefined" &&
          Array.isArray(video_sources) &&
          video_sources.length) {
        sendResponse(200, JSON.stringify(video_sources));
      }
    } catch (e) {}
  };
  checkExistingSources();
  // Android can inject initialization scripts after remote-page scripts have run.
  // Keep checking the page's populated global array so a missed XHR/fetch is recoverable.
  setInterval(checkExistingSources, 300);

  // Prevent a player preview from producing audio in either capture window.
  document.addEventListener("play", function (event) {
    if (event.target && typeof event.target.muted === "boolean") {
      event.target.muted = true;
      event.target.pause();
    }
  }, true);
})();"#;

fn read_callback_request(stream: &mut std::net::TcpStream) -> Option<(String, String, String)> {
    const MAX_BODY: usize = 2 * 1024 * 1024;
    let mut buffer = Vec::new();
    let mut method = String::new();
    let mut path = String::new();
    let mut expected = None;

    loop {
        if buffer.len() > MAX_BODY + 16 * 1024 {
            return None;
        }

        let mut chunk = [0u8; 4096];
        let read = match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return None,
            Ok(read) => read,
        };
        buffer.extend_from_slice(&chunk[..read]);

        if expected.is_none() {
            let Some(end) = buffer.windows(4).position(|part| part == b"\r\n\r\n") else {
                continue;
            };
            let headers = String::from_utf8_lossy(&buffer[..end]);
            let mut request_line = headers.lines().next()?.split_whitespace();
            method = request_line.next()?.to_ascii_uppercase();
            path = request_line.next()?.to_string();
            if path.is_empty() {
                return None;
            }
            expected = Some(
                headers
                    .lines()
                    .filter_map(|line| line.split_once(':'))
                    .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                    .unwrap_or(0),
            );
            buffer.drain(..end + 4);
            if expected.is_some_and(|length| length > MAX_BODY) {
                return None;
            }
        }

        if let Some(length) = expected {
            if buffer.len() >= length {
                return Some((
                    method,
                    path,
                    String::from_utf8_lossy(&buffer[..length]).to_string(),
                ));
            }
        }
    }
}

fn callback_response(stream: &mut std::net::TcpStream, status: u16) {
    const CORS: &str =
        "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: content-type\r\nCache-Control: no-store\r\n";
    let (reason, body) = match status {
        200 => ("OK", "OK"),
        204 => ("No Content", ""),
        404 => ("Not Found", ""),
        405 => ("Method Not Allowed", ""),
        422 => ("Unprocessable Content", ""),
        _ => ("Internal Server Error", ""),
    };
    let content_type = if body.is_empty() {
        ""
    } else {
        "Content-Type: text/plain; charset=utf-8\r\n"
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n{CORS}{content_type}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}

fn callback_server(
    timeout: Duration,
) -> Result<(u16, std::sync::mpsc::Receiver<Vec<Value>>), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    listener.set_nonblocking(true).map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let (sender, receiver) = std::sync::mpsc::channel();

    std::thread::spawn(move || {
        let deadline = Instant::now() + timeout + Duration::from_secs(3);
        while Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
                    let Some((method, path, body)) = read_callback_request(&mut stream) else {
                        continue;
                    };
                    let sources = match validate_callback_request(&method, &path, &body) {
                        Ok(Some(sources)) => sources,
                        Ok(None) => {
                            callback_response(&mut stream, 204);
                            continue;
                        }
                        Err(status) => {
                            callback_response(&mut stream, status);
                            continue;
                        }
                    };

                    callback_response(&mut stream, 200);
                    let _ = sender.send(sources);
                    break;
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(_) => break,
            }
        }
    });

    Ok((port, receiver))
}

fn parse_video_sources(body: &str) -> Result<Vec<Value>, String> {
    let value: Value = serde_json::from_str(body)
        .map_err(|error| format!("Could not parse the player source response: {error}"))?;
    let sources = value
        .as_array()
        .cloned()
        .or_else(|| value.get("sources").and_then(Value::as_array).cloned())
        .or_else(|| value.pointer("/data/sources").and_then(Value::as_array).cloned())
        .or_else(|| value.get("data").and_then(Value::as_array).cloned())
        .or_else(|| value.get("results").and_then(Value::as_array).cloned())
        .ok_or_else(|| "The player response did not contain a source list".to_string())?;

    let sources: Vec<Value> = sources
        .into_iter()
        .filter(|item| valid_video_source_url(&s(item.get("src"))))
        .collect();
    if sources.is_empty() {
        return Err("The player returned no supported HTTPS video sources".to_string());
    }

    Ok(sources
        .into_iter()
        .filter(|item| !is_premium_source(item))
        .collect())
}

/// Read a populated video_sources assignment from the player HTML without relying on
/// a WebView. Parse balanced brackets so nested arrays and quoted brackets are safe.
fn extract_video_sources_from_page(page: &str) -> Option<Vec<Value>> {
    let assignment = regex::Regex::new(r"\bvideo_sources\s*=\s*\[").ok()?;
    let bytes = page.as_bytes();
    let mut best: Option<Vec<Value>> = None;

    for matched in assignment.find_iter(page) {
        let start = matched.end().checked_sub(1)?;
        let mut depth = 0usize;
        let mut in_string = false;
        let mut escaped = false;

        for index in start..bytes.len() {
            let byte = bytes[index];
            if in_string {
                if escaped {
                    escaped = false;
                } else if byte == b'\\' {
                    escaped = true;
                } else if byte == b'"' {
                    in_string = false;
                }
                continue;
            }

            match byte {
                b'"' => in_string = true,
                b'[' => depth += 1,
                b']' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        if let Ok(sources) = parse_video_sources(&page[start..=index]) {
                            // An empty parsed list is meaningful: the page only exposed
                            // Premium sources, which must not trigger another capture window.
                            if best.as_ref().map_or(true, |current| sources.len() > current.len()) {
                                best = Some(sources);
                            }
                        }
                        break;
                    }
                }
                _ => {}
            }
        }
    }

    best
}

async fn browser_sources_once(
    app: &AppHandle,
    player_url: &str,
    visible: bool,
    timeout: Duration,
) -> Result<Vec<Value>, String> {
    if !valid_vid3rb_player_url(player_url) {
        return Err("Unsupported player page URL".to_string());
    }
    let (port, receiver) = callback_server(timeout)?;
    let label = format!("sources-{}", WINDOW_ID.fetch_add(1, Ordering::Relaxed));
    let script = SOURCE_HOOK
        .replace("__PORT__", &port.to_string())
        .replace("__VISIBLE__", if visible { "true" } else { "false" });
    let url = player_url.parse().map_err(|error| format!("{error}"))?;

    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        // Do not allow a validated player page to navigate the capture window
        // to another origin while the source-capture initialization script is installed.
        .on_navigation(|url| valid_vid3rb_player_url(url.as_str()))
        .title(if visible {
            "Anime3rb - جاري التحقق"
        } else {
            "Anime3rb - Source capture"
        })
        .inner_size(
            if visible { 720.0 } else { 1280.0 },
            if visible { 480.0 } else { 820.0 },
        )
        .visible(visible)
        .initialization_script(&script)
        .build()
        .map_err(|error| error.to_string())?;

    let received = tauri::async_runtime::spawn_blocking(move || {
        receiver.recv_timeout(timeout)
    })
    .await;
    // Always close the temporary WebView, including timeout and task-error paths.
    let _ = window.close();

    let sources = received
        .map_err(|error| error.to_string())?
        .map_err(|error| match error {
            std::sync::mpsc::RecvTimeoutError::Timeout => {
                "Timed out waiting for a valid player source response".to_string()
            }
            std::sync::mpsc::RecvTimeoutError::Disconnected => {
                "The player capture listener stopped unexpectedly".to_string()
            }
        })?;

    Ok(sources)
}

async fn browser_sources(app: &AppHandle, player_url: &str) -> Result<Vec<Value>, String> {
    match browser_sources_once(app, player_url, false, Duration::from_secs(12)).await {
        Ok(sources) => Ok(sources),
        Err(hidden_error) => {
            browser_sources_once(app, player_url, true, Duration::from_secs(60))
                .await
                .map_err(|visible_error| {
                    format!("Hidden capture failed ({hidden_error}); visible verification failed: {visible_error}")
                })
        }
    }
}
/// Validate a loopback capture request before acknowledging it or stopping the listener.
/// The source parser is the single authority for JSON shape and playable HTTPS URLs.
fn validate_callback_request(
    method: &str,
    path: &str,
    body: &str,
) -> Result<Option<Vec<Value>>, u16> {
    if path != "/capture" {
        return Err(404);
    }

    match method {
        "OPTIONS" => Ok(None),
        // parse_video_sources rejects malformed/empty upstream payloads. A policy
        // filter may still return an empty list when every otherwise-valid source is Premium;
        // preserve that valid "no free sources" result for the player UI.
        "POST" => parse_video_sources(body).map(Some).map_err(|_| 422),
        _ => Err(405),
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
mod live_network_integration_tests {
    #[tokio::test]
    #[ignore = "requires the live Anime3rb service; run cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored"]
    async fn scrapes_home_search_and_anime() {
        let home = super::home().await.unwrap();
        assert!(!home.rails.is_empty(), "home has no rails");
        assert!(!home.rails[0].items.is_empty());

        let found = super::search("one piece".into()).await.unwrap();
        assert!(
            found.iter().any(|item| item.url == "https://anime3rb.com/titles/one-piece"),
            "search did not find One Piece: {found:?}"
        );

        let first = super::browse(1).await.unwrap();
        assert_eq!(first.len(), 20, "catalog page 1 should have 20 titles");
        assert!(super::browse(5000).await.unwrap().is_empty(), "catalog should end");

        let show = super::anime("https://anime3rb.com/titles/one-piece".into()).await.unwrap();
        assert_eq!(show.name, "One Piece");
        assert!(show.episodes.len() > 1000);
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
        assert_eq!(super::source_resolution(parsed[0].get("res")), Some(1080));

        let wrapped = json!({
            "data": {
                "sources": [
                    {"label":"720p","res":"720","src":"https://video.example/720.m3u8"}
                ]
            }
        });
        let parsed = super::parse_video_sources(&wrapped.to_string()).unwrap();
        assert_eq!(super::source_resolution(parsed[0].get("res")), Some(720));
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
        assert_eq!(super::s(parsed[0].get("label")), "good");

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
        assert_eq!(super::s(sources[1].get("res")), "1080");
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
        assert_eq!(super::s(sources[0].get("res")), "720");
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
mod source_capture_validation_tests {
    use super::{callback_server, validate_callback_request};
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    const VALID_SOURCES: &str = r#"[{"label":"720p","res":"720","src":"https://cdn.provider.example/720.m3u8"}]"#;

    fn post_capture(port: u16, path: &str, body: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.as_bytes().len()
        );
        stream.write_all(request.as_bytes()).unwrap();

        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        String::from_utf8(response).unwrap()
    }

    #[test]
    fn rejects_non_capture_paths_and_unsupported_methods() {
        assert_eq!(validate_callback_request("POST", "/api/sources", VALID_SOURCES), Err(404));
        assert_eq!(validate_callback_request("GET", "/capture", VALID_SOURCES), Err(405));
        assert_eq!(validate_callback_request("OPTIONS", "/capture", ""), Ok(None));
    }

    #[test]
    fn rejects_error_empty_and_unplayable_source_payloads() {
        for body in [
            "not json",
            r#"{"error":"upstream unavailable"}"#,
            "[]",
            r#"[{"label":"720p","res":"720"}]"#,
            r#"[{"src":"http://cdn.provider.example/720.m3u8"}]"#,
        ] {
            assert_eq!(validate_callback_request("POST", "/capture", body), Err(422));
        }
    }

    #[test]
    fn accepts_only_payloads_with_at_least_one_valid_playable_source() {
        let sources = validate_callback_request("POST", "/capture", VALID_SOURCES)
            .unwrap()
            .unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0]["label"], "720p");
    }

    #[test]
    fn callback_listener_keeps_waiting_after_invalid_and_unrelated_posts() {
        let (port, receiver) = callback_server(Duration::from_secs(3)).unwrap();

        let invalid = post_capture(port, "/capture", r#"{"error":"not a source list"}"#);
        assert!(invalid.starts_with("HTTP/1.1 422 "), "{invalid}");

        let unrelated = post_capture(port, "/api/sources", VALID_SOURCES);
        assert!(unrelated.starts_with("HTTP/1.1 404 "), "{unrelated}");

        let valid = post_capture(port, "/capture", VALID_SOURCES);
        assert!(valid.starts_with("HTTP/1.1 200 "), "{valid}");

        let sources = receiver.recv_timeout(Duration::from_secs(1)).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0]["src"], "https://cdn.provider.example/720.m3u8");
    }
}

#[cfg(test)]
mod scraper_client_reuse_tests {
    #[test]
    fn reuses_one_process_wide_client() {
        assert!(std::ptr::eq(
            super::scraper_client(),
            super::scraper_client()
        ));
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
        assert_eq!(parsed[0]["label"], "1080p");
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
