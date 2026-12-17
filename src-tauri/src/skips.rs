use crate::providers::{self, Capability};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    future::Future,
    sync::{LazyLock, OnceLock, RwLock},
    time::{Duration, Instant},
};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAL_ID_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const MAL_ID_CACHE_CAPACITY: usize = 128;

// Ending markers should only occur near the end of an episode. Reject mismatched AniSkip records.
const MIN_ED_START_RATIO: f64 = 0.70;
const RETRY_DELAYS: [Duration; 2] = [Duration::from_millis(250), Duration::from_millis(750)];

static SKIP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static MAL_ID_CACHE: OnceLock<RwLock<MalIdCache>> = OnceLock::new();

fn client() -> &'static reqwest::Client {
    SKIP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .expect("valid skip lookup HTTP client configuration")
    })
}

#[derive(Serialize, Clone)]
pub struct Skip {
    pub start: f64,
    pub end: f64,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AutoSkipKind {
    Opening,
    Ending,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoSkip {
    pub start: f64,
    pub end: f64,
    pub kind: AutoSkipKind,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skips {
    /// True only when AniSkip returned at least one usable skip marker.
    pub found: bool,
    /// Combined intervals retained for the existing manual Skip action.
    pub ranges: Vec<Skip>,
    /// Only unambiguous OP/ED markers; mixed and recap markers remain manual-only.
    pub auto_ranges: Vec<AutoSkip>,
}

#[derive(Debug)]
struct LookupError {
    message: String,
    retryable: bool,
}

impl LookupError {
    fn retryable(message: impl Into<String>) -> Self {
        Self { message: message.into(), retryable: true }
    }

    fn permanent(message: impl Into<String>) -> Self {
        Self { message: message.into(), retryable: false }
    }

    fn from_status(status: reqwest::StatusCode, provider: &str) -> Self {
        let retryable = status == reqwest::StatusCode::REQUEST_TIMEOUT
            || status == reqwest::StatusCode::TOO_MANY_REQUESTS
            || status.is_server_error();
        let message = format!("{provider} returned HTTP {status}");
        if retryable { Self::retryable(message) } else { Self::permanent(message) }
    }
}

// AniSkip uses 404 when no skip records match the requested episode/duration.
fn is_aniskip_no_data_status(status: reqwest::StatusCode) -> bool {
    status == reqwest::StatusCode::NOT_FOUND
}

async fn retry_lookup<T, F, Fut>(
    mut operation: F,
    delays: &[Duration],
) -> Result<T, String>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, LookupError>>,
{
    for attempt in 0..=delays.len() {
        match operation().await {
            Ok(value) => return Ok(value),
            Err(error) if !error.retryable => return Err(error.message),
            Err(error) => {
                if let Some(delay) = delays.get(attempt) {
                    tokio::time::sleep(*delay).await;
                } else {
                    return Err(error.message);
                }
            }
        }
    }

    unreachable!("retry loop always returns a value or an error")
}

#[derive(Clone)]
struct MalIdCacheEntry {
    mal_id: u64,
    expires_at: Instant,
}

#[derive(Default)]
struct MalIdCache {
    entries: HashMap<String, MalIdCacheEntry>,
}

impl MalIdCache {
    fn key(title: &str) -> String {
        title.trim().to_lowercase()
    }

    fn get(&mut self, title: &str, now: Instant) -> Option<u64> {
        let key = Self::key(title);
        match self.entries.get(&key).cloned() {
            Some(entry) if entry.expires_at > now => Some(entry.mal_id),
            Some(_) => {
                self.entries.remove(&key);
                None
            }
            None => None,
        }
    }

    fn insert(&mut self, title: &str, mal_id: u64, now: Instant) {
        let key = Self::key(title);
        if key.is_empty() {
            return;
        }

        self.entries.retain(|_, entry| entry.expires_at > now);
        if !self.entries.contains_key(&key) && self.entries.len() >= MAL_ID_CACHE_CAPACITY {
            if let Some(oldest) = self.entries
                .iter()
                .min_by_key(|(_, entry)| entry.expires_at)
                .map(|(key, _)| key.clone())
            {
                self.entries.remove(&oldest);
            }
        }

        self.entries.insert(key, MalIdCacheEntry {
            mal_id,
            expires_at: now + MAL_ID_CACHE_TTL,
        });
    }
}

fn cached_mal_id(title: &str) -> Option<u64> {
    let cache = MAL_ID_CACHE.get_or_init(|| RwLock::new(MalIdCache::default()));
    let mut cache = cache.write().unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.get(title, Instant::now())
}

fn cache_mal_id(title: &str, mal_id: u64) {
    let cache = MAL_ID_CACHE.get_or_init(|| RwLock::new(MalIdCache::default()));
    let mut cache = cache.write().unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.insert(title, mal_id, Instant::now());
}

/// The season a title names: "Season 2", "2nd Season", "S2", "Second Season",
/// "الموسم 2", "II", or a small trailing number ("Spy x Family 2").
fn season_marker(title: &str) -> Option<u32> {
    let lower = title.to_lowercase();
    static PATTERNS: LazyLock<[Regex; 4]> = LazyLock::new(|| [
        r"\bseason\s*(\d{1,2})\b",
        r"\b(\d{1,2})(?:st|nd|rd|th)\s+season\b",
        r"\bs(\d{1,2})\b",
        r"الموسم\s*(\d{1,2})",
    ]
    .map(|source| Regex::new(source).expect("valid season pattern")));
    for pattern in PATTERNS.iter() {
        if let Some(number) = pattern
            .captures(&lower)
            .and_then(|captures| captures.get(1)?.as_str().parse::<u32>().ok())
        {
            return Some(number);
        }
    }
    let words = [("second", 2), ("third", 3), ("fourth", 4), ("fifth", 5), ("sixth", 6)];
    for (word, number) in words {
        if lower.contains(&format!("{word} season")) {
            return Some(number);
        }
    }
    let trimmed = lower.trim_end_matches(|c: char| !c.is_alphanumeric());
    let last = trimmed.rsplit(|c: char| c.is_whitespace()).next().unwrap_or("");
    match last {
        "ii" => return Some(2),
        "iii" => return Some(3),
        "iv" => return Some(4),
        _ => {}
    }
    if trimmed.contains(' ') {
        if let Ok(number) = last.parse::<u32>() {
            if (2..=9).contains(&number) {
                return Some(number);
            }
        }
    }
    None
}

/// AniList's single best `Media(search:)` hit was often another season of the
/// same show (a "Season 2" title matched season 1), so skip times landed on
/// the wrong moments. Take a page of hits and keep the one whose own titles
/// name the same season; with no such hit for a later season, report none.
fn parse_mal_id_response(body: Value, title: &str) -> Result<Option<u64>, LookupError> {
    if body.get("errors").and_then(Value::as_array).is_some_and(|errors| !errors.is_empty()) {
        return Err(LookupError::retryable("AniList returned GraphQL errors"));
    }

    let media = body.pointer("/data/Page/media")
        .and_then(Value::as_array)
        .ok_or_else(|| LookupError::retryable("AniList response did not contain data.Page.media"))?;

    let wanted = season_marker(title).unwrap_or(1);
    let mut first = None;
    for item in media {
        let Some(mal) = item.get("idMal").and_then(Value::as_u64) else { continue };
        first.get_or_insert(mal);
        let names = ["/title/romaji", "/title/english"]
            .iter()
            .filter_map(|pointer| item.pointer(pointer).and_then(Value::as_str))
            .chain(item.get("synonyms").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str));
        let season = names.filter_map(season_marker).next().unwrap_or(1);
        if season == wanted {
            return Ok(Some(mal));
        }
    }
    // A first-season title keeps the old best-hit behaviour.
    Ok(if wanted == 1 { first } else { None })
}

async fn mal_id_lookup(title: &str) -> Result<Option<u64>, LookupError> {
    let response = client()
        .post("https://graphql.anilist.co")
        .json(&json!({
            "query": "query($s:String){Page(perPage:8){media(search:$s,type:ANIME){idMal title{romaji english} synonyms}}}",
            "variables": { "s": title }
        }))
        .send()
        .await
        .map_err(|error| LookupError::retryable(format!("AniList request failed: {error}")))?;

    let status = response.status();
    if !status.is_success() {
        return Err(LookupError::from_status(status, "AniList"));
    }

    let body = response.json::<Value>().await
        .map_err(|error| LookupError::retryable(format!("AniList response was invalid: {error}")))?;
    parse_mal_id_response(body, title)
}

async fn mal_id(title: &str) -> Result<Option<u64>, String> {
    if title.trim().is_empty() {
        return Ok(None);
    }

    if let Some(mal_id) = cached_mal_id(title) {
        return Ok(Some(mal_id));
    }

    let result = retry_lookup(|| mal_id_lookup(title), &RETRY_DELAYS).await?;
    if let Some(mal_id) = result {
        cache_mal_id(title, mal_id);
    }
    Ok(result)
}

fn is_valid_aniskip_result(item: &Value) -> bool {
    let has_skip_type = item
        .get("skipType")
        .and_then(Value::as_str)
        .is_some_and(|kind| matches!(kind, "op" | "ed" | "mixed-op" | "mixed-ed" | "recap"));
    let interval = item.get("interval").and_then(Value::as_object);
    let start = interval
        .and_then(|value| value.get("startTime"))
        .and_then(Value::as_f64);
    let end = interval
        .and_then(|value| value.get("endTime"))
        .and_then(Value::as_f64);

    has_skip_type
        && start.is_some_and(|value| value.is_finite() && value >= 0.0)
        && end.is_some_and(f64::is_finite)
        && matches!((start, end), (Some(start), Some(end)) if end > start)
}

fn parse_aniskip_response(body: Value) -> Result<Option<Vec<Value>>, LookupError> {
    let found = body.get("found").and_then(Value::as_bool)
        .ok_or_else(|| LookupError::retryable("AniSkip response did not contain a valid found flag"))?;
    let results = body.get("results").and_then(Value::as_array)
        .ok_or_else(|| LookupError::retryable("AniSkip response did not contain a results array"))?;

    if !found {
        if !results.is_empty() {
            return Err(LookupError::retryable("AniSkip returned results while found was false"));
        }
        return Ok(None);
    }

    if results.is_empty() {
        return Err(LookupError::retryable("AniSkip marked results as found but returned an empty array"));
    }
    if results.iter().any(|item| !is_valid_aniskip_result(item)) {
        return Err(LookupError::retryable("AniSkip returned malformed skip result data"));
    }

    Ok(Some(results.clone()))
}

/// AniSkip only answers for a length close to the upload it knows, so try the neighbours too.
async fn fetch_ranges(mal: u64, episode: u32, length: u32) -> Result<Option<Vec<Value>>, String> {
    let url = format!(
        "https://api.aniskip.com/v2/skip-times/{mal}/{episode}?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength={length}"
    );

    retry_lookup(|| async {
        let response = client().get(&url).header("user-agent", UA).send().await
            .map_err(|error| LookupError::retryable(format!("AniSkip request failed: {error}")))?;

        let status = response.status();
        if is_aniskip_no_data_status(status) {
            // No records for this duration is expected; let the caller try the neighbouring lengths.
            return Ok(None);
        }
        if !status.is_success() {
            return Err(LookupError::from_status(status, "AniSkip"));
        }

        let body = response.json::<Value>().await
            .map_err(|error| LookupError::retryable(format!("AniSkip response was invalid: {error}")))?;
        parse_aniskip_response(body)
    }, &RETRY_DELAYS).await
}

fn parse_skip_results(results: &[Value], length: f64) -> Skips {
    let mut ranges: Vec<Skip> = Vec::new();
    let mut auto_ranges: Vec<AutoSkip> = Vec::new();
    for item in results {
        let kind = item.pointer("/skipType").and_then(Value::as_str).unwrap_or("");
        let start = item.pointer("/interval/startTime").and_then(Value::as_f64);
        let end = item.pointer("/interval/endTime").and_then(Value::as_f64);
        let (Some(start), Some(end)) = (start, end) else { continue };
        let start = start.max(0.0);
        let end = end.min(length);
        if end <= start {
            continue;
        }
        if matches!(kind, "ed" | "mixed-ed") && start < length * MIN_ED_START_RATIO {
            // Reject implausibly early ED records so they cannot create an early Skip action.
            continue;
        }
        ranges.push(Skip { start, end });

        // Do not auto-skip mixed markers: AniSkip defines them as OP/ED mixed with story.
        // Recaps are also deliberately manual-only.
        let auto_kind = match kind {
            "op" => Some(AutoSkipKind::Opening),
            "ed" => Some(AutoSkipKind::Ending),
            _ => None,
        };
        if let Some(kind) = auto_kind {
            auto_ranges.push(AutoSkip { start, end, kind });
        }
    }

    ranges.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    auto_ranges.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    let mut merged: Vec<Skip> = Vec::new();
    for range in ranges {
        match merged.last_mut() {
            Some(last) if range.start <= last.end => last.end = last.end.max(range.end),
            _ => merged.push(range),
        }
    }

    Skips {
        found: !merged.is_empty(),
        ranges: merged,
        auto_ranges,
    }
}

#[tauri::command]
pub async fn skips(
    title: String,
    episode: u32,
    length: f64,
    provider: Option<String>,
) -> Result<Skips, String> {
    if !providers::supports(provider.as_deref(), Capability::Anime)? {
        return Ok(Skips { found: false, ranges: Vec::new(), auto_ranges: Vec::new() });
    }
    if !length.is_finite() || length <= 0.0 {
        return Ok(Skips { found: false, ranges: Vec::new(), auto_ranges: Vec::new() });
    }

    let Some(mal) = mal_id(&title).await? else {
        // A successful AniList response without a MAL mapping is valid no-data, not a request error.
        return Ok(Skips { found: false, ranges: Vec::new(), auto_ranges: Vec::new() });
    };
    let size = length.round().max(0.0) as u32;

    let mut results = Vec::new();
    for probe in [size, size.saturating_sub(2), size.saturating_add(2)] {
        if let Some(items) = fetch_ranges(mal, episode, probe).await? {
            if !items.is_empty() {
                results = items;
                break;
            }
        }
    }

    Ok(parse_skip_results(&results, length))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn mal_id_cache_hits_and_expires() {
        let now = Instant::now();
        let mut cache = MalIdCache::default();
        cache.insert("  One Piece  ", 21, now);

        assert_eq!(cache.get("one piece", now + Duration::from_secs(1)), Some(21));
        assert_eq!(cache.get("ONE PIECE", now + MAL_ID_CACHE_TTL), None);
        assert!(cache.entries.is_empty());
    }

    #[test]
    fn mal_id_cache_is_bounded_and_evicts_the_oldest_entry() {
        let now = Instant::now();
        let mut cache = MalIdCache::default();
        for id in 1..=(MAL_ID_CACHE_CAPACITY as u64 + 1) {
            cache.insert(&format!("anime {id}"), id, now + Duration::from_secs(id));
        }

        assert_eq!(cache.entries.len(), MAL_ID_CACHE_CAPACITY);
        let check_at = now + Duration::from_secs(MAL_ID_CACHE_CAPACITY as u64 + 2);
        assert_eq!(cache.get("anime 1", check_at), None);
        assert_eq!(cache.get("anime 129", check_at), Some(129));
    }

    #[test]
    fn reads_the_season_a_title_names() {
        assert_eq!(season_marker("Mushoku Tensei II: Isekai Ittara Honki Dasu"), None);
        assert_eq!(season_marker("Mushoku Tensei: Jobless Reincarnation Season 2"), Some(2));
        assert_eq!(season_marker("Shingeki no Kyojin 3rd Season"), Some(3));
        assert_eq!(season_marker("Kaguya-sama: Love is War Second Season"), Some(2));
        assert_eq!(season_marker("Overlord III"), Some(3));
        assert_eq!(season_marker("Spy x Family 2"), Some(2));
        assert_eq!(season_marker("Jujutsu Kaisen S2"), Some(2));
        assert_eq!(season_marker("الموسم 4"), Some(4));
        assert_eq!(season_marker("Mob Psycho 100"), None);
        assert_eq!(season_marker("Frieren: Beyond Journey's End"), None);
    }

    #[test]
    fn picks_the_anilist_hit_for_the_same_season() {
        let page = json!({ "data": { "Page": { "media": [
            { "idMal": 101, "title": { "romaji": "Kimetsu no Yaiba", "english": "Demon Slayer" }, "synonyms": [] },
            { "idMal": 202, "title": { "romaji": "Kimetsu no Yaiba: Yuukaku-hen", "english": "Demon Slayer Season 2" }, "synonyms": [] },
            { "idMal": 303, "title": { "romaji": "Kimetsu no Yaiba 3rd Season", "english": null }, "synonyms": ["Demon Slayer Season 3"] }
        ] } } });
        assert_eq!(parse_mal_id_response(page.clone(), "Demon Slayer Season 2").unwrap(), Some(202));
        assert_eq!(parse_mal_id_response(page.clone(), "Demon Slayer 3rd Season").unwrap(), Some(303));
        assert_eq!(parse_mal_id_response(page.clone(), "Demon Slayer").unwrap(), Some(101));
        // No hit names season 5: no skip times rather than another season's.
        assert_eq!(parse_mal_id_response(page, "Demon Slayer Season 5").unwrap(), None);
    }

    #[test]
    fn valid_no_data_responses_are_not_errors() {
        assert_eq!(
            parse_mal_id_response(json!({ "data": { "Page": { "media": [] } } }), "Frieren").unwrap(),
            None
        );
        assert_eq!(
            parse_aniskip_response(json!({ "found": false, "results": [] })).unwrap(),
            None
        );
        assert!(is_aniskip_no_data_status(reqwest::StatusCode::NOT_FOUND));
        assert!(!is_aniskip_no_data_status(reqwest::StatusCode::TOO_MANY_REQUESTS));
        assert!(!is_aniskip_no_data_status(reqwest::StatusCode::INTERNAL_SERVER_ERROR));
        assert!(
            parse_aniskip_response(json!({ "found": true, "results": [] }))
                .unwrap_err()
                .retryable
        );
        assert!(
            parse_aniskip_response(json!({ "found": false, "results": [{ "unexpected": true }] }))
                .unwrap_err()
                .retryable
        );
    }

    #[test]
    fn malformed_provider_responses_are_retryable_errors() {
        assert!(parse_mal_id_response(json!({}), "Frieren").unwrap_err().retryable);
        assert!(parse_aniskip_response(json!({ "results": [] })).unwrap_err().retryable);
        assert!(parse_aniskip_response(json!({ "found": false })).unwrap_err().retryable);
        assert!(
            parse_aniskip_response(json!({
                "found": true,
                "results": [{
                    "skipType": "op",
                    "interval": { "startTime": 10.0 }
                }]
            }))
            .unwrap_err()
            .retryable
        );
    }

    #[test]
    fn valid_aniskip_results_are_preserved() {
        let parsed = parse_aniskip_response(json!({
            "found": true,
            "results": [{
                "skipType": "op",
                "interval": { "startTime": 90.5, "endTime": 180.3 }
            }]
        }))
        .unwrap()
        .unwrap();

        assert_eq!(parsed.len(), 1);
    }

    #[test]
    fn unsupported_types_and_negative_intervals_are_rejected() {
        let unsupported_type = json!({
            "found": true,
            "results": [{
                "skipType": "unknown",
                "interval": { "startTime": 10.0, "endTime": 20.0 }
            }]
        });
        let negative_start = json!({
            "found": true,
            "results": [{
                "skipType": "op",
                "interval": { "startTime": -1.0, "endTime": 20.0 }
            }]
        });

        assert!(parse_aniskip_response(unsupported_type).unwrap_err().retryable);
        assert!(parse_aniskip_response(negative_start).unwrap_err().retryable);
    }

    #[test]
    fn only_transient_http_statuses_are_retried() {
        for status in [
            reqwest::StatusCode::REQUEST_TIMEOUT,
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            reqwest::StatusCode::INTERNAL_SERVER_ERROR,
            reqwest::StatusCode::BAD_GATEWAY,
            reqwest::StatusCode::SERVICE_UNAVAILABLE,
        ] {
            assert!(LookupError::from_status(status, "provider").retryable);
        }

        for status in [
            reqwest::StatusCode::BAD_REQUEST,
            reqwest::StatusCode::UNAUTHORIZED,
            reqwest::StatusCode::NOT_FOUND,
        ] {
            assert!(!LookupError::from_status(status, "provider").retryable);
        }
    }

    #[tokio::test]
    async fn retries_transient_failures_then_returns_success() {
        let attempts = AtomicUsize::new(0);
        let result = retry_lookup(|| async {
            if attempts.fetch_add(1, Ordering::SeqCst) < 2 {
                Err(LookupError::retryable("temporary failure"))
            } else {
                Ok(Some(42_u64))
            }
        }, &[Duration::ZERO, Duration::ZERO]).await;

        assert_eq!(result.unwrap(), Some(42));
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn retry_exhaustion_returns_an_error_instead_of_empty_data() {
        let attempts = AtomicUsize::new(0);
        let result: Result<(), String> = retry_lookup(|| async {
            attempts.fetch_add(1, Ordering::SeqCst);
            Err(LookupError::retryable("upstream unavailable"))
        }, &[Duration::ZERO, Duration::ZERO]).await;

        assert_eq!(result.unwrap_err(), "upstream unavailable");
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn permanent_errors_are_not_retried() {
        let attempts = AtomicUsize::new(0);
        let result: Result<(), String> = retry_lookup(|| async {
            attempts.fetch_add(1, Ordering::SeqCst);
            Err(LookupError::permanent("bad request"))
        }, &[Duration::ZERO, Duration::ZERO]).await;

        assert_eq!(result.unwrap_err(), "bad request");
        assert_eq!(attempts.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn parses_fixture_ranges_and_merges_overlaps() {
        let result = parse_skip_results(
            &[
                json!({"skipType":"op","interval":{"startTime":0.0,"endTime":80.0}}),
                json!({"skipType":"mixed-op","interval":{"startTime":70.0,"endTime":100.0}}),
                json!({"skipType":"ed","interval":{"startTime":1200.0,"endTime":1430.0}}),
                json!({"skipType":"op","interval":{"startTime":1500.0,"endTime":1600.0}}),
            ],
            1434.87,
        );

        assert!(result.found);
        assert_eq!(result.ranges.len(), 2);
        assert_eq!((result.ranges[0].start, result.ranges[0].end), (0.0, 100.0));
        assert_eq!((result.ranges[1].start, result.ranges[1].end), (1200.0, 1430.0));
        assert_eq!(result.auto_ranges.len(), 2);
        assert_eq!(result.auto_ranges[0].kind, AutoSkipKind::Opening);
        assert_eq!((result.auto_ranges[0].start, result.auto_ranges[0].end), (0.0, 80.0));
        assert_eq!(result.auto_ranges[1].kind, AutoSkipKind::Ending);
    }

    #[test]
    fn clamps_fixture_ranges_to_episode_boundaries() {
        let result = parse_skip_results(
            &[
                json!({"skipType":"op","interval":{"startTime":-5.0,"endTime":20.0}}),
                json!({"skipType":"op","interval":{"startTime":30.0,"endTime":100.0}}),
                json!({"skipType":"ed","interval":{"startTime":350.0,"endTime":550.0}}),
            ],
            500.0,
        );

        assert!(result.found);
        assert_eq!(result.ranges.len(), 3);
        assert_eq!((result.ranges[0].start, result.ranges[0].end), (0.0, 20.0));
        assert_eq!((result.ranges[1].start, result.ranges[1].end), (30.0, 100.0));
        assert_eq!((result.ranges[2].start, result.ranges[2].end), (350.0, 500.0));
        assert_eq!(result.auto_ranges.len(), 3);
        assert_eq!((result.auto_ranges[2].start, result.auto_ranges[2].end), (350.0, 500.0));
    }

    #[test]
    fn ignores_early_ending_markers_for_skip_ranges() {
        // 4:20 is only about 18% into a 23:40 episode, so reject this mismatched ED data.
        let result = parse_skip_results(
            &[
                json!({"skipType":"op","interval":{"startTime":0.0,"endTime":80.0}}),
                json!({"skipType":"ed","interval":{"startTime":260.0,"endTime":360.0}}),
                json!({"skipType":"mixed-ed","interval":{"startTime":500.0,"endTime":590.0}}),
            ],
            1420.0,
        );

        assert!(result.found);
        assert_eq!(result.ranges.len(), 1);
        assert_eq!((result.ranges[0].start, result.ranges[0].end), (0.0, 80.0));
        assert_eq!(result.auto_ranges.len(), 1);
        assert_eq!(result.auto_ranges[0].kind, AutoSkipKind::Opening);
    }

    #[test]
    fn ignores_malformed_and_non_positive_fixture_ranges() {
        let result = parse_skip_results(
            &[
                json!({"skipType":"op","interval":{"startTime":50.0,"endTime":40.0}}),
                json!({"skipType":"op","interval":{"startTime":null,"endTime":70.0}}),
                json!({"skipType":"op","interval":{"startTime":10.0,"endTime":10.0}}),
                json!({"skipType":"op","interval":{"endTime":15.0}}),
            ],
            100.0,
        );

        assert!(!result.found);
        assert!(result.ranges.is_empty());
        assert!(result.auto_ranges.is_empty());
    }

    #[test]
    fn auto_ranges_include_only_pure_opening_and_ending_markers() {
        let result = parse_skip_results(
            &[
                json!({"skipType":"op","interval":{"startTime":90.0,"endTime":170.0}}),
                json!({"skipType":"mixed-op","interval":{"startTime":170.0,"endTime":220.0}}),
                json!({"skipType":"ed","interval":{"startTime":1200.0,"endTime":1400.0}}),
                json!({"skipType":"mixed-ed","interval":{"startTime":1240.0,"endTime":1380.0}}),
                json!({"skipType":"recap","interval":{"startTime":500.0,"endTime":600.0}}),
            ],
            1420.0,
        );

        assert_eq!(result.auto_ranges.len(), 2);
        assert_eq!(result.auto_ranges[0].kind, AutoSkipKind::Opening);
        assert_eq!(result.auto_ranges[1].kind, AutoSkipKind::Ending);
    }

    #[tokio::test]
    async fn skips_invalid_lengths_without_network_requests() {
        for length in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let result = super::skips("One Piece".into(), 1071, length, None).await.unwrap();
            assert!(!result.found);
            assert!(result.ranges.is_empty());
            assert!(result.auto_ranges.is_empty());
        }
    }

    // Keep real upstream checks available for manual use, not as flaky unit-test dependencies.
    #[tokio::test]
    #[ignore = "manual live AniList/AniSkip integration check"]
    async fn finds_one_piece_1071_opening() {
        let result = super::skips("One Piece".into(), 1071, 1434.87, None).await.unwrap();
        assert!(result.ranges.iter().any(|r| r.start < 5.0 && r.end > 60.0), "no opening found");
    }
}
