//! YouTube Data API v3: search and charts only. Songs play in YouTube's own
//! embedded player in the webview, never as a stream pulled out here.
//!
//! The API key comes from `YOUTUBE_API_KEY`, read when the app runs or, for
//! release builds, when it is compiled. It travels in a header, so it never
//! shows in a URL or in an error message.
//!
//! The daily quota is small (a search costs 100 of 10,000 units), so answers
//! are kept for half an hour.

use super::*;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

const API: &str = "https://www.googleapis.com/youtube/v3";
const HOST: &str = "www.googleapis.com";
const MUSIC_CATEGORY: &str = "10";
const CACHE_TTL: Duration = Duration::from_secs(30 * 60);
const CACHE_LIMIT: usize = 200;

fn api_key() -> Option<String> {
    std::env::var("YOUTUBE_API_KEY")
        .ok()
        .or_else(|| option_env!("YOUTUBE_API_KEY").map(str::to_owned))
        .map(|key| key.trim().to_owned())
        .filter(|key| !key.is_empty() && key.len() <= 100 && key.bytes().all(|byte| byte.is_ascii_graphic()))
}

static CACHE: OnceLock<Mutex<HashMap<String, (Instant, Value)>>> = OnceLock::new();

fn cached(key: &str) -> Option<Value> {
    let cache = CACHE.get_or_init(Default::default).lock().ok()?;
    cache.get(key).filter(|(at, _)| at.elapsed() < CACHE_TTL).map(|(_, value)| value.clone())
}

fn remember(key: String, value: &Value) {
    if let Ok(mut cache) = CACHE.get_or_init(Default::default).lock() {
        if cache.len() >= CACHE_LIMIT {
            cache.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
            if cache.len() >= CACHE_LIMIT {
                cache.clear();
            }
        }
        cache.insert(key, (Instant::now(), value.clone()));
    }
}

/// Why the API said no, in words, from its error body.
fn error_reason(body: &Value) -> Option<String> {
    let reason = body.pointer("/error/errors/0/reason").and_then(Value::as_str)?;
    let message = body.pointer("/error/message").and_then(Value::as_str).unwrap_or("");
    Some(match reason {
        "quotaExceeded" | "dailyLimitExceeded" | "rateLimitExceeded" => "YouTube's daily quota is used up".to_owned(),
        _ if reason == "keyInvalid" || message.contains("API key not valid") => "The YouTube API key is not valid".to_owned(),
        "accessNotConfigured" | "forbidden" => "The YouTube API key may not use the YouTube Data API".to_owned(),
        other => format!("YouTube refused the request ({other})"),
    })
}

async fn get(path: &str, params: &[(&str, &str)]) -> Result<Value, String> {
    let key = api_key().ok_or_else(|| "YouTube is not set up in this build (no API key)".to_owned())?;
    let url = build_url(API, path, params)?;
    let cache_key = url.to_string();
    if let Some(value) = cached(&cache_key) {
        return Ok(value);
    }
    let response = client()?
        .get(url)
        .header("X-Goog-Api-Key", key)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| format!("{HOST}: {}", error.without_url()))?;
    let status = response.status();
    let body = read_limited(response, MAX_JSON_BYTES)
        .await
        .map_err(|error| format!("{HOST}: {error}"))?;
    let value: Option<Value> = serde_json::from_slice(&body).ok();
    if !status.is_success() {
        return Err(value
            .as_ref()
            .and_then(error_reason)
            .unwrap_or_else(|| format!("{HOST} answered HTTP {}", status.as_u16())));
    }
    let value = value.ok_or_else(|| format!("{HOST} returned malformed JSON"))?;
    remember(cache_key, &value);
    Ok(value)
}

pub(super) fn valid_video_id(value: &str) -> bool {
    value.len() == 11 && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// `PT1H2M3S` → 3723.
fn iso_duration(value: &str) -> Option<f64> {
    let rest = value.strip_prefix("PT")?;
    let (mut total, mut number) = (0u64, String::new());
    for character in rest.chars() {
        if character.is_ascii_digit() {
            number.push(character);
            continue;
        }
        let amount: u64 = number.parse().ok()?;
        number.clear();
        total += amount
            * match character {
                'H' => 3600,
                'M' => 60,
                'S' => 1,
                _ => return None,
            };
    }
    (number.is_empty() && total > 0).then_some(total as f64)
}

/// Video-only words that don't belong in a song title.
fn clean_title(title: &str) -> String {
    static NOISE: OnceLock<regex::Regex> = OnceLock::new();
    let noise = NOISE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)\s*[\(\[【「]\s*(?:official\s*)?(?:music\s*video|video|audio|lyric(?:s)?(?:\s*video)?|visuali[sz]er|mv|m/v|hd|4k|hq|live\s*video|performance\s*video|creditless[^\)\]]*|clean[^\)\]]*)\s*[\)\]】」]|\s*[-–|]\s*official\s*(?:music\s*)?(?:video|audio|mv)\s*$|\s+official\s+(?:music\s+)?(?:video|audio|mv)\s*$|\s+(?:official\s+)?mv\s*$",
        )
        .expect("valid title pattern")
    });
    let cleaned = noise.replace_all(title, "");
    let cleaned = cleaned.trim().trim_matches(|c: char| c == '-' || c == '|' || c.is_whitespace());
    if cleaned.is_empty() { title.trim().to_owned() } else { cleaned.to_owned() }
}

/// The artist and song from a video title such as "LiSA - Gurenge (Official
/// Video)"; otherwise the channel, without YouTube's "- Topic" and "VEVO".
fn artist_and_title(video_title: &str, channel: &str) -> (String, String) {
    let channel = channel
        .trim()
        .trim_end_matches(" - Topic")
        .trim_end_matches(" Official YouTube Channel")
        .trim_end_matches(" Official YouTube")
        .trim_end_matches(" Official Channel")
        .trim_end_matches(" Official")
        .trim_end_matches("VEVO")
        .trim()
        .to_owned();
    let title = clean_title(&unescape(video_title));
    for separator in [" - ", " – ", " — ", " | "] {
        if let Some((artist, song)) = title.split_once(separator) {
            let (artist, song) = (artist.trim(), clean_title(song));
            if !artist.is_empty() && !song.is_empty() && artist.chars().count() <= 60 {
                return (artist.to_owned(), song);
            }
        }
    }
    (channel, title)
}

/// The Data API returns titles HTML-escaped.
fn unescape(text: &str) -> String {
    text.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

pub(super) fn map_video(value: &Value) -> Option<MusicTrack> {
    let id = text(value, "id").filter(|id| valid_video_id(id))?;
    let snippet = value.get("snippet")?;
    // Only videos YouTube lets other apps embed, and not age-restricted ones
    // (those never play embedded).
    if value.pointer("/status/embeddable").and_then(Value::as_bool) == Some(false)
        || value.pointer("/status/privacyStatus").and_then(Value::as_str).is_some_and(|status| status != "public")
        || value.pointer("/contentDetails/contentRating/ytRating").and_then(Value::as_str) == Some("ytAgeRestricted")
        || snippet.get("liveBroadcastContent").and_then(Value::as_str).is_some_and(|live| live != "none")
    {
        return None;
    }
    let (artist, title) = artist_and_title(&text(snippet, "title")?, &text(snippet, "channelTitle").unwrap_or_default());
    let artwork = snippet.get("thumbnails").and_then(|thumbs| {
        ["maxres", "standard", "high", "medium", "default"]
            .iter()
            .find_map(|size| thumbs.get(size).and_then(|thumb| https_field(thumb, "url")))
    });
    Some(MusicTrack {
        id: format!("{SOURCE_YOUTUBE}:{id}"),
        source: SOURCE_YOUTUBE.to_owned(),
        title,
        artist,
        album: None,
        artwork,
        duration_seconds: value
            .pointer("/contentDetails/duration")
            .and_then(Value::as_str)
            .and_then(iso_duration),
        full_length: true,
        explicit: false,
        extra: None,
        anime: None,
    })
}

fn map_videos(body: &Value, limit: usize) -> Vec<MusicTrack> {
    array(body, "items").iter().filter_map(map_video).take(limit).collect()
}

/// The most watched music videos in a country (1 quota unit).
pub async fn popular(region: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let max = limit.clamp(1, 50).to_string();
    let body = get(
        "/videos",
        &[
            ("part", "snippet,contentDetails,status"),
            ("chart", "mostPopular"),
            ("videoCategoryId", MUSIC_CATEGORY),
            ("regionCode", region),
            ("maxResults", &max),
        ],
    )
    .await?;
    Ok(map_videos(&body, limit))
}

/// Music videos matching the text (101 quota units: the search, then the
/// details for durations and embedding).
pub async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let max = limit.clamp(1, 50).to_string();
    let found = get(
        "/search",
        &[
            ("part", "id"),
            ("type", "video"),
            ("videoCategoryId", MUSIC_CATEGORY),
            ("videoEmbeddable", "true"),
            ("videoSyndicated", "true"),
            ("maxResults", &max),
            ("q", query),
        ],
    )
    .await?;
    let ids: Vec<&str> = array(&found, "items")
        .iter()
        .filter_map(|item| item.pointer("/id/videoId").and_then(Value::as_str))
        .filter(|id| valid_video_id(id))
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let joined = ids.join(",");
    let details = get("/videos", &[("part", "snippet,contentDetails,status"), ("id", &joined)]).await?;
    // Keep the search's order.
    let mut tracks = map_videos(&details, limit);
    tracks.sort_by_key(|track| ids.iter().position(|id| track.id.ends_with(id)).unwrap_or(usize::MAX));
    Ok(tracks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_iso_durations() {
        assert_eq!(iso_duration("PT3M20S"), Some(200.0));
        assert_eq!(iso_duration("PT1H2M3S"), Some(3723.0));
        assert_eq!(iso_duration("PT45S"), Some(45.0));
        assert_eq!(iso_duration("P1D"), None);
        assert_eq!(iso_duration("PT"), None);
        assert_eq!(iso_duration("PT3X"), None);
    }

    #[test]
    fn splits_artist_and_title_and_drops_video_words() {
        assert_eq!(
            artist_and_title("LiSA - Gurenge (Official Music Video)", "LiSA Official YouTube"),
            ("LiSA".into(), "Gurenge".into())
        );
        assert_eq!(
            artist_and_title("YOASOBI「アイドル」 Official Music Video", "Ayase / YOASOBI"),
            ("Ayase / YOASOBI".into(), "YOASOBI「アイドル」".into())
        );
        assert_eq!(artist_and_title("Blue Bird", "Ikimono-gakari - Topic"), ("Ikimono-gakari".into(), "Blue Bird".into()));
        assert_eq!(
            artist_and_title("Rock &amp; Roll [Lyrics]", "SomeVEVO"),
            ("Some".into(), "Rock & Roll".into())
        );
        assert_eq!(artist_and_title("عمرو دياب - تملي معاك | Amr Diab", "Amr Diab"), ("عمرو دياب".into(), "تملي معاك | Amr Diab".into()));
    }

    #[test]
    fn maps_only_public_embeddable_videos() {
        let video = |id: &str, embeddable: bool, rating: Option<&str>| {
            json!({
                "id": id,
                "snippet": {
                    "title": "TK - Unravel",
                    "channelTitle": "TK",
                    "liveBroadcastContent": "none",
                    "thumbnails": { "high": { "url": "https://i.ytimg.com/vi/x/hqdefault.jpg" }, "default": { "url": "http://bad" } }
                },
                "contentDetails": { "duration": "PT4M", "contentRating": rating.map(|r| json!({ "ytRating": r })).unwrap_or(json!({})) },
                "status": { "embeddable": embeddable, "privacyStatus": "public" }
            })
        };
        let track = map_video(&video("dQw4w9WgXcQ", true, None)).expect("mapped");
        assert_eq!(track.id, "youtube:dQw4w9WgXcQ");
        assert_eq!(track.title, "Unravel");
        assert_eq!(track.artist, "TK");
        assert_eq!(track.duration_seconds, Some(240.0));
        assert!(track.full_length);
        assert_eq!(track.artwork.as_deref(), Some("https://i.ytimg.com/vi/x/hqdefault.jpg"));
        assert!(map_video(&video("dQw4w9WgXcQ", false, None)).is_none());
        assert!(map_video(&video("dQw4w9WgXcQ", true, Some("ytAgeRestricted"))).is_none());
        assert!(map_video(&video("short", true, None)).is_none());
        assert!(map_video(&video("../../etc/aa", true, None)).is_none());
    }

    #[test]
    fn explains_api_errors_without_the_key() {
        let quota = json!({ "error": { "errors": [{ "reason": "quotaExceeded" }], "message": "x" } });
        assert_eq!(error_reason(&quota).as_deref(), Some("YouTube's daily quota is used up"));
        assert_eq!(error_reason(&json!({})), None);
    }

    #[test]
    fn validates_video_ids() {
        assert!(valid_video_id("dQw4w9WgXcQ"));
        assert!(valid_video_id("a-b_c123456"));
        assert!(!valid_video_id("dQw4w9WgXc"));
        assert!(!valid_video_id("dQw4w9WgX/Q"));
    }

    #[tokio::test]
    #[ignore = "needs YOUTUBE_API_KEY and the network"]
    async fn live_youtube() {
        let popular = popular("SA", 10).await.expect("popular");
        assert!(!popular.is_empty());
        let found = search("LiSA Gurenge", 5).await.expect("search");
        println!("{found:#?}");
        assert!(!found.is_empty());
    }
}
