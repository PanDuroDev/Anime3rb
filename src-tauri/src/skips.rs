use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
static SKIP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static MAL_ID_CACHE: OnceLock<Mutex<HashMap<String, (u64, Instant)>>> = OnceLock::new();
const MAL_ID_CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);

fn client() -> &'static reqwest::Client {
    SKIP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn cached_mal_id(title: &str) -> Option<u64> {
    let key = title.trim().to_lowercase();
    let mut cache = MAL_ID_CACHE.get_or_init(|| Mutex::new(HashMap::new())).lock().ok()?;
    let now = Instant::now();
    cache.retain(|_, (_, expires_at)| *expires_at > now);
    cache.get(&key).map(|(id, _)| *id)
}

fn cache_mal_id(title: &str, id: u64) {
    if let Ok(mut cache) = MAL_ID_CACHE.get_or_init(|| Mutex::new(HashMap::new())).lock() {
        let now = Instant::now();
        cache.retain(|_, (_, expires_at)| *expires_at > now);
        if cache.len() >= 500 {
            cache.clear();
        }
        cache.insert(title.trim().to_lowercase(), (id, now + MAL_ID_CACHE_TTL));
    }
}

fn empty_skips() -> Skips {
    Skips { ranges: Vec::new(), content_end: 0.0 }
}

#[derive(Serialize, Clone)]
pub struct Skip {
    pub start: f64,
    pub end: f64,
}

#[derive(Serialize)]
pub struct Skips {
    pub ranges: Vec<Skip>,
    pub content_end: f64,
}

async fn mal_id(title: &str) -> Result<Option<u64>, String> {
    if let Some(id) = cached_mal_id(title) {
        return Ok(Some(id));
    }

    let payload = json!({
        "query": "query($s:String){Media(search:$s,type:ANIME){idMal}}",
        "variables": { "s": title }
    });
    let mut last_error = String::from("AniList lookup failed");

    for attempt in 0..3 {
        let response = match client()
            .post("https://graphql.anilist.co")
            .json(&payload)
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            last_error = format!("AniList returned HTTP {status}");
            if attempt < 2 {
                tokio::time::sleep(Duration::from_millis(500 * (attempt + 1))).await;
                continue;
            }
            break;
        }
        if !status.is_success() {
            return Err(format!("AniList returned HTTP {status}"));
        }

        let body = match response.json::<Value>().await {
            Ok(body) => body,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };

        if let Some(id) = body.pointer("/data/Media/idMal").and_then(Value::as_u64) {
            cache_mal_id(title, id);
            return Ok(Some(id));
        }
        if body.get("errors").is_some() {
            return Err("AniList returned a GraphQL error".to_string());
        }
        return Ok(None);
    }

    Err(last_error)
}

/// AniSkip only answers for a length close to the upload it knows, so try the neighbours too.
async fn fetch_ranges(mal: u64, episode: u32, length: u32) -> Result<Vec<Value>, String> {
    let url = format!(
        "https://api.aniskip.com/v2/skip-times/{mal}/{episode}?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength={length}"
    );
    let mut last_error = String::from("AniSkip lookup failed");

    for attempt in 0..3 {
        let response = match client().get(&url).header("user-agent", UA).send().await {
            Ok(response) => response,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };

        let status = response.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Ok(Vec::new());
        }
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            last_error = format!("AniSkip returned HTTP {status}");
            if attempt < 2 {
                tokio::time::sleep(Duration::from_millis(500 * (attempt + 1))).await;
                continue;
            }
            break;
        }
        if !status.is_success() {
            return Ok(Vec::new());
        }

        let body = match response.json::<Value>().await {
            Ok(body) => body,
            Err(error) => {
                last_error = error.to_string();
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(300 * (attempt + 1))).await;
                    continue;
                }
                break;
            }
        };
        if body.get("found").and_then(Value::as_bool) != Some(true) {
            return Ok(Vec::new());
        }
        return Ok(body.get("results").and_then(Value::as_array).cloned().unwrap_or_default());
    }

    Err(last_error)
}

#[tauri::command]
pub async fn skips(title: String, episode: u32, length: f64) -> Result<Skips, String> {
    if !length.is_finite() || length <= 0.0 {
        return Ok(Skips { ranges: Vec::new(), content_end: 0.0 });
    }

    let Some(mal) = mal_id(&title).await? else {
        return Ok(empty_skips());
    };
    let size = length.round().max(0.0) as u32;

    let mut results = Vec::new();
    for probe in [size, size.saturating_sub(2), size + 2] {
        results = fetch_ranges(mal, episode, probe).await?;
        if !results.is_empty() {
            break;
        }
    }

    let mut ranges: Vec<Skip> = Vec::new();
    let mut endings: Vec<f64> = Vec::new();
    for item in &results {
        let kind = item.pointer("/skipType").and_then(Value::as_str).unwrap_or("");
        let start = item.pointer("/interval/startTime").and_then(Value::as_f64);
        let end = item.pointer("/interval/endTime").and_then(Value::as_f64);
        let (Some(start), Some(end)) = (start, end) else { continue };
        let start = start.max(0.0);
        let end = end.min(length);
        if end <= start {
            continue;
        }
        if matches!(kind, "ed" | "mixed-ed") {
            // The ending normally runs into the next-episode preview; cap it so the Next pill
            // still lands near the real content end.
            endings.push((start + 90.0).min(end));
        }
        ranges.push(Skip { start, end });
    }

    ranges.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    let mut merged: Vec<Skip> = Vec::new();
    for range in ranges {
        match merged.last_mut() {
            Some(last) if range.start <= last.end => last.end = last.end.max(range.end),
            _ => merged.push(range),
        }
    }

    endings.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let content_end = endings
        .get(endings.len().saturating_sub(1) / 2)
        .copied()
        .filter(|end| *end > 0.0 && *end < length - 3.0)
        .unwrap_or(0.0);

    Ok(Skips { ranges: merged, content_end })
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn skips_invalid_lengths_without_network_requests() {
        for length in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let result = super::skips("One Piece".into(), 1071, length).await.unwrap();
            assert!(result.ranges.is_empty());
            assert_eq!(result.content_end, 0.0);
        }
    }

    #[tokio::test]
    async fn finds_one_piece_1071_opening() {
        let result = super::skips("One Piece".into(), 1071, 1434.87).await.unwrap();
        assert!(result.ranges.iter().any(|r| r.start < 5.0 && r.end > 60.0), "no opening found");
    }
}
