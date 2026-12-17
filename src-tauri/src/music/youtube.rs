//! YouTube Data API v3, for search and charts when youtube.js and yt-dlp
//! can't answer, and the way out for youtube.js's own requests.
//!
//! The API key comes from `YOUTUBE_API_KEY`, read when the app runs or, for
//! release builds, when it is compiled. It travels in a header, so it never
//! shows in a URL or in an error message.
//!
//! The daily quota is small (100 searches) and shared by everyone using the
//! app, so answers are kept for half an hour.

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

pub(super) async fn get(path: &str, params: &[(&str, &str)]) -> Result<Value, String> {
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

/// Whether YouTube plays this video in a country. Unknown countries pass.
fn plays_in(value: &Value, region: Option<&str>) -> bool {
    let (Some(region), Some(limits)) = (region, value.pointer("/contentDetails/regionRestriction")) else {
        return true;
    };
    let lists = |key: &str| {
        limits
            .get(key)
            .and_then(Value::as_array)
            .map(|codes| codes.iter().filter_map(Value::as_str).any(|code| code.eq_ignore_ascii_case(region)))
    };
    lists("blocked") != Some(true) && lists("allowed") != Some(false)
}

/// YouTube has no chart for some countries (Syria, Palestine, Sudan, China…).
fn unknown_region(error: &str) -> bool {
    error.contains("invalidRegionCode") || error.contains("videoChartNotFound")
}

/// Video-only words that don't belong in a song title.
fn clean_title(title: &str) -> String {
    static NOISE: OnceLock<regex::Regex> = OnceLock::new();
    let noise = NOISE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)\s*[\(\[【「]\s*(?:official\s*)?(?:(?:hd\s*|4k\s*)?(?:music\s*)?video(?:\s*clip)?|official|v[ií]deo\s*oficial|clip\s*officiel|audio|lyric(?:s)?(?:\s*video)?|visuali[sz]er|mv|m/v|hd|4k|hq|live\s*video|performance\s*video|creditless[^\)\]]*|clean[^\)\]]*)\s*[\)\]】」]|\s*[-–|]\s*official\s*(?:music\s*)?(?:video|audio|mv)\s*$|\s+official\s+(?:music\s+)?(?:video|audio|mv)\s*$|\s+(?:official\s+)?mv\s*$|\s*-\s*(?:official\s*)?music\s*video\s*-\s*$",
        )
        .expect("valid title pattern")
    });
    let cleaned = noise.replace_all(title, "");
    let cleaned = cleaned.trim().trim_matches(|c: char| c == '-' || c == '|' || c.is_whitespace());
    if cleaned.is_empty() { title.trim().to_owned() } else { cleaned.to_owned() }
}

/// The artist and song from a video title such as "LiSA - Gurenge (Official
/// Video)"; otherwise the channel, without YouTube's "- Topic" and "VEVO".
pub(super) fn artist_and_title(video_title: &str, channel: &str) -> (String, String) {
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
    // "Song / Artist" and "Artist / Song" are both common in Japan: the side
    // the channel is named after is the artist.
    if let Some((left, right)) = title.split_once(" / ") {
        let (left, right) = (clean_title(left), clean_title(right));
        let names_channel = |side: &str| {
            let (side, channel) = (match_key(side), match_key(&channel));
            !side.is_empty() && !channel.is_empty() && (channel.contains(&side) || side.contains(&channel))
        };
        if names_channel(&left) && !right.is_empty() && !left.contains(" - ") {
            return (left, right);
        }
        if names_channel(&right) && !left.is_empty() && !left.contains(" - ") {
            return (right, left);
        }
    }
    // Not " | ": what follows it is a note far more often than the song.
    for separator in [" - ", " – ", " — "] {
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
        downloadable: false,
    })
}

fn map_videos(body: &Value, viewer: Option<&str>) -> Vec<MusicTrack> {
    array(body, "items").iter().filter(|video| plays_in(video, viewer)).filter_map(map_video).collect()
}

/// Charts list Shorts too; a full song runs longer than this.
const SHORTEST_SONG_S: f64 = 70.0;

/// The most watched music videos in a country (1 quota unit), for someone
/// watching from `viewer`. A country without a chart gets the US one.
pub async fn popular(region: &str, viewer: Option<&str>, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let body = match chart(region).await {
        Err(error) if region != "US" && unknown_region(&error) => chart("US").await?,
        answer => answer?,
    };
    let mut tracks = dedupe_tracks(map_videos(&body, viewer));
    tracks.retain(|track| track.duration_seconds.is_none_or(|seconds| seconds >= SHORTEST_SONG_S));
    tracks.truncate(limit);
    Ok(tracks)
}

async fn chart(region: &str) -> Result<Value, String> {
    get(
        "/videos",
        &[
            ("part", "snippet,contentDetails,status"),
            ("chart", "mostPopular"),
            ("videoCategoryId", MUSIC_CATEGORY),
            ("regionCode", region),
            // One unit whatever the size; some are dropped here.
            ("maxResults", "50"),
        ],
    )
    .await
}

/// Music videos matching the text (101 quota units: the search, then the
/// details for durations and embedding). Only songs that play in the
/// viewer's country.
pub async fn search(query: &str, viewer: Option<&str>, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let max = limit.clamp(1, 50).to_string();
    let mut params = vec![
        ("part", "id"),
        ("type", "video"),
        ("videoCategoryId", MUSIC_CATEGORY),
        ("videoEmbeddable", "true"),
        ("videoSyndicated", "true"),
        ("maxResults", max.as_str()),
        ("q", query),
    ];
    if let Some(viewer) = viewer {
        params.push(("regionCode", viewer));
    }
    let found = match get("/search", &params).await {
        Err(error) if viewer.is_some() && unknown_region(&error) => {
            params.pop();
            get("/search", &params).await?
        }
        answer => answer?,
    };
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
    let mut tracks = map_videos(&details, viewer);
    tracks.sort_by_key(|track| ids.iter().position(|id| track.id.ends_with(id)).unwrap_or(usize::MAX));
    tracks.truncate(limit);
    Ok(tracks)
}

/// The lists youtube.js reads; nothing that plays or needs an account.
const PAGE_PATHS: [&str; 3] = ["/youtubei/v1/config", "/youtubei/v1/search", "/youtubei/v1/browse"];
const PAGE_HEADERS: [&str; 8] = [
    "accept",
    "accept-language",
    "content-type",
    "user-agent",
    "x-goog-visitor-id",
    "x-origin",
    "x-youtube-client-name",
    "x-youtube-client-version",
];

fn page_url(raw: &str) -> Option<Url> {
    let url = Url::parse(&https_url(raw)?).ok()?;
    (url.host_str() == Some("www.youtube.com") && url.port().is_none() && PAGE_PATHS.contains(&url.path())).then_some(url)
}

pub(super) async fn page_request(url: &str, headers: &HashMap<String, String>, body: String) -> Result<(u16, String), String> {
    let url = page_url(url).ok_or_else(|| "Unsupported YouTube address".to_owned())?;
    if body.len() > 64 * 1024 {
        return Err("The request is too large".to_owned());
    }
    let mut request = client()?.post(url).header("origin", "https://www.youtube.com").body(body);
    for (name, value) in headers {
        if PAGE_HEADERS.contains(&name.to_ascii_lowercase().as_str()) {
            request = request.header(name, value);
        }
    }
    let response = request.send().await.map_err(|error| format!("www.youtube.com: {}", error.without_url()))?;
    let status = response.status().as_u16();
    let body = read_limited(response, MAX_JSON_BYTES).await.map_err(|error| format!("www.youtube.com: {error}"))?;
    Ok((status, String::from_utf8_lossy(&body).into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn leaves_out_videos_blocked_where_the_viewer_is() {
        let video = |limits: Value| json!({ "contentDetails": { "regionRestriction": limits } });
        assert!(!plays_in(&video(json!({ "blocked": ["SA", "AE"] })), Some("SA")));
        assert!(plays_in(&video(json!({ "blocked": ["SA"] })), Some("KW")));
        assert!(!plays_in(&video(json!({ "allowed": ["JP"] })), Some("SA")));
        assert!(!plays_in(&video(json!({ "allowed": [] })), Some("SA")), "allowed nowhere");
        assert!(plays_in(&video(json!({ "allowed": ["JP"] })), None));
        assert!(plays_in(&json!({}), Some("SA")));
        assert!(unknown_region("YouTube refused the request (invalidRegionCode)"));
        assert!(!unknown_region("YouTube's daily quota is used up"));
    }

    #[test]
    fn finds_the_artist_on_either_side_of_a_slash() {
        let pair = |title: &str, channel: &str| artist_and_title(title, channel);
        let is = |artist: &str, title: &str| (artist.to_owned(), title.to_owned());
        assert_eq!(pair("BE:FIRST / Dance on Christmas -Music Video-", "BE:FIRST Official"), is("BE:FIRST", "Dance on Christmas"));
        assert_eq!(pair("だって僕は / 星街すいせい(official)", "星街すいせい"), is("星街すいせい", "だって僕は"));
        assert_eq!(pair("星街すいせい - ビビデバ / THE FIRST TAKE", "THE FIRST TAKE"), is("星街すいせい", "ビビデバ / THE FIRST TAKE"));
        assert_eq!(pair("back number - ヒロイン / from Taipei", "back number"), is("back number", "ヒロイン / from Taipei"));
        assert_eq!(pair("Ozuna x De La Rose - Malas Ideas  (Video Oficial)", "Ozuna"), is("Ozuna x De La Rose", "Malas Ideas"));
    }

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
        assert_eq!(artist_and_title("ABC Song | Learn ABC", "ABC Kids"), ("ABC Kids".into(), "ABC Song | Learn ABC".into()));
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
    fn lets_only_youtube_lists_through() {
        assert!(page_url("https://www.youtube.com/youtubei/v1/search?prettyPrint=false").is_some());
        for bad in [
            "http://www.youtube.com/youtubei/v1/search",
            "https://www.youtube.com.evil.example/youtubei/v1/search",
            "https://user@www.youtube.com/youtubei/v1/search",
            "https://www.youtube.com:8443/youtubei/v1/search",
            "https://www.youtube.com/youtubei/v1/player",
            "https://www.youtube.com/youtubei/v1/search/../player",
            "https://example.com/youtubei/v1/search",
        ] {
            assert!(page_url(bad).is_none(), "{bad}");
        }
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
        // Syria has no chart of its own.
        for region in ["SA", "JP", "SY"] {
            let popular = popular(region, Some("SA"), 12).await.expect("popular");
            assert!(!popular.is_empty());
            for track in popular {
                println!("{region} {} — {}", track.artist, track.title);
            }
        }
        let found = search("LiSA Gurenge", Some("SY"), 3).await.expect("search");
        println!("{found:#?}");
        assert!(!found.is_empty());
    }
}
