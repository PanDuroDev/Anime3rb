//! Music: tracks, radio stations and lyrics from the public APIs of Audius,
//! AnimeThemes, Radio Browser and LRCLIB, and from YouTube: youtube.js in the
//! page (src/lib/youtube-source.ts), yt-dlp on computers, then the Data API.
//!
//! Every source fails on its own. A source that answers with an error page,
//! a browser challenge or a block is reported as unavailable; nothing here
//! tries to get around such an answer.

use reqwest::Url;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::OnceLock;
use std::time::Duration;

mod animethemes;
mod audius;
pub mod download;
pub mod island;
mod lyrics;
pub(crate) mod playlist;
mod radio;
mod youtube;
pub mod ytdlp;

/// Descriptive agent, as Radio Browser and LRCLIB ask of API clients.
const UA: &str = "Kurogane (https://github.com/PanDuroDev/Kurogane)";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;
use crate::disk_cache::IMAGES;
use crate::scrape::{frame_image_bytes, is_cloudflare_challenge, IMAGE_MAX_AGE, IMAGE_MAX_BYTES};
const MAX_REDIRECTS: usize = 5;

const SOURCE_AUDIUS: &str = "audius";
const SOURCE_ANIMETHEMES: &str = "animethemes";
const SOURCE_RADIO: &str = "radio";
const SOURCE_YOUTUBE: &str = "youtube";

// ---------------------------------------------------------------- contract

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicTrack {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork: Option<String>,
    pub duration_seconds: Option<f64>,
    pub full_length: bool,
    pub explicit: bool,
    pub extra: Option<String>,
    pub anime: Option<String>,
    /// The source itself offers the song as a download.
    pub downloadable: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicStation {
    pub id: String,
    pub name: String,
    pub country: Option<String>,
    pub country_code: Option<String>,
    pub tags: Vec<String>,
    pub artwork: Option<String>,
    pub codec: Option<String>,
    pub bitrate: Option<u32>,
    pub url: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicSection {
    pub id: String,
    pub title: String,
    pub tracks: Vec<MusicTrack>,
    pub stations: Vec<MusicStation>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MusicHome {
    pub sections: Vec<MusicSection>,
    pub unavailable: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MusicSearchResult {
    pub tracks: Vec<MusicTrack>,
    pub stations: Vec<MusicStation>,
    pub unavailable: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicStream {
    pub url: String,
    pub full_length: bool,
    pub mime: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
    /// When the line stops being sung, when the source says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<u64>,
    /// The line's words (or syllables) with their own times; joined, they are
    /// exactly `text`. Empty when only the line is timed.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<LyricWord>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricWord {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicLyrics {
    pub synced: Option<Vec<LyricLine>>,
    pub plain: Option<String>,
    pub instrumental: bool,
    /// The length of the recording the lyrics were timed to, when known. A
    /// video of another length (an intro, a remix) won't match its timing.
    pub duration_seconds: Option<f64>,
    /// The lyrics are from another version of the song (the original of a
    /// remix, say), so their times don't apply even if the lengths agree.
    pub other_version: bool,
}

// ---------------------------------------------------------------- commands

/// Everything on the music page but YouTube's charts, which the page gets
/// itself. `without_youtube`: it couldn't, so Audius' full songs stand in.
/// `only_audius`: just those, for a page that already has the rest.
#[tauri::command]
pub async fn music_home(
    country_code: Option<String>,
    without_youtube: Option<bool>,
    only_audius: Option<bool>,
) -> Result<MusicHome, String> {
    if only_audius.unwrap_or(false) {
        let mut home = MusicHome::default();
        home.unavailable.push(SOURCE_YOUTUBE.to_owned());
        push_track_section(&mut home, "trending-audius", "Trending on Audius", SOURCE_AUDIUS, within(audius::trending(20)).await);
        return Ok(home);
    }
    let country = country_code.as_deref().and_then(normalize_country_code);
    let without_youtube = without_youtube.unwrap_or(false);
    let (audius, themes, local, popular) = tokio::join!(
        optional(without_youtube, within(audius::trending(20))),
        within(animethemes::seasonal(20)),
        async {
            match &country {
                // A few more than shown: HLS ones are left out where they don't play.
                Some(code) => Some(within(radio::by_country(code, 18)).await),
                None => None,
            }
        },
        within(radio::top_voted(18)),
    );

    let mut home = MusicHome::default();
    if let Some(audius) = audius {
        home.unavailable.push(SOURCE_YOUTUBE.to_owned());
        push_track_section(&mut home, "trending-audius", "Trending on Audius", SOURCE_AUDIUS, audius);
    }
    push_track_section(&mut home, "anime-themes", "Anime themes", SOURCE_ANIMETHEMES, themes);
    if let Some(local) = local {
        push_station_section(&mut home, "radio-local", "Radio near you", local);
    }
    push_station_section(&mut home, "radio-top", "Popular radio", popular);
    Ok(home)
}

#[tauri::command]
pub async fn music_search(
    query: String,
    source: Option<String>,
    country_code: Option<String>,
    skip_youtube: Option<bool>,
) -> Result<MusicSearchResult, String> {
    // The page gets YouTube's songs itself (src/lib/youtube-provider.ts).
    let skip_youtube = skip_youtube.unwrap_or(false);
    let country = country_code.as_deref().and_then(normalize_country_code);
    let query = query.trim().to_owned();
    if query.chars().count() > 200 {
        return Err("The search text is too long".to_owned());
    }
    let wanted = match source.as_deref().map(str::trim) {
        None | Some("") | Some("all") => None,
        Some(name @ (SOURCE_YOUTUBE | SOURCE_AUDIUS | SOURCE_ANIMETHEMES | SOURCE_RADIO)) => Some(name.to_owned()),
        Some(_) => return Err("Unknown music source".to_owned()),
    };
    let mut result = MusicSearchResult::default();
    if query.is_empty() {
        return Ok(result);
    }
    let want = |name: &str| wanted.as_deref().is_none_or(|wanted| wanted == name);
    // Searching everything leaves out Audius: songs come from YouTube. It can
    // still be searched on its own.
    let only = |name: &str| wanted.as_deref() == Some(name);

    let (yt, au, at, ra) = tokio::join!(
        optional(want(SOURCE_YOUTUBE) && !skip_youtube, within(youtube::search(&query, country.as_deref(), 25))),
        optional(only(SOURCE_AUDIUS), within(audius::search(&query, 20))),
        optional(want(SOURCE_ANIMETHEMES), within(animethemes::search(&query, 12))),
        optional(want(SOURCE_RADIO), within(radio::search(&query, 10))),
    );
    // Without YouTube (its daily quota runs out, say), Audius has full songs.
    let au = match &yt {
        Some(Err(_)) if wanted.is_none() => Some(within(audius::search(&query, 20)).await),
        _ => au,
    };
    for (name, outcome) in [(SOURCE_YOUTUBE, yt), (SOURCE_ANIMETHEMES, at), (SOURCE_AUDIUS, au)] {
        match outcome {
            Some(Ok(tracks)) => result.tracks.extend(tracks),
            Some(Err(error)) => mark_unavailable(&mut result.unavailable, name, &error),
            None => {}
        }
    }
    match ra {
        Some(Ok(stations)) => result.stations = stations,
        Some(Err(error)) => mark_unavailable(&mut result.unavailable, SOURCE_RADIO, &error),
        None => {}
    }
    Ok(result)
}

/// YouTube's charts from its Data API.
#[tauri::command]
pub async fn music_youtube_charts(country_code: Option<String>) -> Result<MusicHome, String> {
    let country = country_code.as_deref().and_then(normalize_country_code);
    let region = country.clone().unwrap_or_else(|| "US".to_owned());
    let viewer = country.as_deref();
    let (top, japan) = tokio::join!(within(youtube::popular(&region, viewer, 30)), async {
        if region == "JP" { Ok(Vec::new()) } else { within(youtube::popular("JP", viewer, 20)).await }
    });
    let mut home = MusicHome::default();
    push_track_section(&mut home, "top-tracks", "Top songs", SOURCE_YOUTUBE, top);
    push_track_section(&mut home, "popular-japan", "Popular in Japan", SOURCE_YOUTUBE, japan);
    Ok(home)
}

/// A search or a playlist read by yt-dlp on a computer.
#[tauri::command]
pub async fn music_ytdlp_list(kind: String, value: String) -> Result<Vec<MusicTrack>, String> {
    let value = value.trim();
    match kind.as_str() {
        "search" if !value.is_empty() && value.chars().count() <= 200 => ytdlp::search(value, 25).await,
        "playlist" => ytdlp::playlist(value, 30).await,
        _ => Err("Unknown question".to_owned()),
    }
}

/// The songs in what yt-dlp listed on Android.
#[tauri::command]
pub fn music_ytdlp_tracks(entries: Vec<Value>) -> Vec<MusicTrack> {
    ytdlp::tracks(entries.iter().take(200))
}

#[derive(Serialize, Debug)]
pub struct YouTubeAnswer {
    status: u16,
    body: String,
}

/// One of youtube.js's requests, to the few addresses its lists come from.
#[tauri::command]
pub async fn music_youtube_request(
    url: String,
    headers: std::collections::HashMap<String, String>,
    body: String,
) -> Result<YouTubeAnswer, String> {
    youtube::page_request(&url, &headers, body).await.map(|(status, body)| YouTubeAnswer { status, body })
}

/// The artist and song in each video's title, given with its channel.
#[tauri::command]
pub fn music_youtube_names(videos: Vec<(String, String)>) -> Vec<(String, String)> {
    videos.iter().take(200).map(|(title, channel)| youtube::artist_and_title(title, channel)).collect()
}

/// A YouTube song, framed like cover art. On Android yt-dlp has already found
/// its address; on a computer it is asked here.
#[tauri::command]
pub async fn music_youtube_audio(id: String, url: Option<String>) -> Result<tauri::ipc::Response, String> {
    let video = id.strip_prefix("youtube:").filter(|id| youtube::valid_video_id(id)).ok_or_else(|| "Invalid track id".to_owned())?;
    let url = match url {
        Some(url) => url,
        None => ytdlp::address(video).await?,
    };
    let (mime, bytes) = ytdlp::audio(&url).await?;
    Ok(tauri::ipc::Response::new(frame_image_bytes(&mime, bytes)))
}

#[tauri::command]
pub async fn music_stream(id: String, title: Option<String>, anime: Option<String>) -> Result<MusicStream, String> {
    let stream = match parse_track_id(&id)? {
        TrackRef::Audius(id) => audius::stream(&id).await?,
        TrackRef::AnimeThemes(id) => animethemes::stream(id, title.as_deref(), anime.as_deref()).await?,
    };
    // Belt and braces: the webview only plays https media.
    if https_url(&stream.url).is_none() {
        return Err("The source did not return a secure stream URL".to_owned());
    }
    Ok(stream)
}

#[tauri::command]
pub async fn music_lyrics(
    title: String,
    artist: String,
    album: Option<String>,
    duration_seconds: Option<f64>,
) -> Result<Option<MusicLyrics>, String> {
    lyrics::find(&title, &artist, album.as_deref(), duration_seconds).await
}

#[tauri::command]
pub async fn music_anime_themes(title: String) -> Result<Vec<MusicTrack>, String> {
    let title = title.trim();
    if title.is_empty() {
        return Ok(Vec::new());
    }
    if title.chars().count() > 200 {
        return Err("The anime title is too long".to_owned());
    }
    animethemes::for_anime(title).await
}

/// Cover art and station logos as framed bytes, like `scrape::image_bytes`.
#[tauri::command]
pub async fn music_image(url: String) -> Result<tauri::ipc::Response, String> {
    let url = validate_image_url(url.trim())?;
    let key = format!("music:{url}");
    if let Some(kept) = IMAGES.get(&key, IMAGE_MAX_AGE).await {
        return Ok(tauri::ipc::Response::new(kept.body));
    }
    let (mime, bytes) = fetch_image(url).await?;
    let framed = frame_image_bytes(&mime, bytes);
    IMAGES.put(&key, framed.clone());
    Ok(tauri::ipc::Response::new(framed))
}

// ---------------------------------------------------------------- home/search helpers

/// One slow source must not hold back the rest of the page.
const SOURCE_DEADLINE: Duration = Duration::from_secs(12);

async fn within<T>(future: impl Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(SOURCE_DEADLINE, future)
        .await
        .unwrap_or_else(|_| Err("took too long to answer".to_owned()))
}

async fn optional<T>(enabled: bool, future: impl Future<Output = T>) -> Option<T> {
    if enabled { Some(future.await) } else { None }
}

fn mark_unavailable(unavailable: &mut Vec<String>, source: &str, error: &str) {
    eprintln!("Music source {source} is unavailable: {error}");
    if !unavailable.iter().any(|name| name == source) {
        unavailable.push(source.to_owned());
    }
}

fn push_track_section(
    home: &mut MusicHome,
    id: &str,
    title: &str,
    source: &str,
    outcome: Result<Vec<MusicTrack>, String>,
) {
    match outcome {
        Ok(tracks) if !tracks.is_empty() => home.sections.push(MusicSection {
            id: id.to_owned(),
            title: title.to_owned(),
            tracks,
            stations: Vec::new(),
        }),
        Ok(_) => {}
        Err(error) => mark_unavailable(&mut home.unavailable, source, &error),
    }
}

fn push_station_section(home: &mut MusicHome, id: &str, title: &str, outcome: Result<Vec<MusicStation>, String>) {
    match outcome {
        Ok(stations) if !stations.is_empty() => home.sections.push(MusicSection {
            id: id.to_owned(),
            title: title.to_owned(),
            tracks: Vec::new(),
            stations,
        }),
        Ok(_) => {}
        Err(error) => mark_unavailable(&mut home.unavailable, SOURCE_RADIO, &error),
    }
}

fn normalize_country_code(code: &str) -> Option<String> {
    let code = code.trim();
    (code.len() == 2 && code.bytes().all(|byte| byte.is_ascii_alphabetic())).then(|| code.to_ascii_uppercase())
}

/// Lowercase letters and digits only, for duplicate and title matching.
fn match_key(text: &str) -> String {
    text.chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Drops repeated ids and repeated title + artist pairs, keeping order.
fn dedupe_tracks(tracks: Vec<MusicTrack>) -> Vec<MusicTrack> {
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    tracks
        .into_iter()
        .filter(|track| {
            let name = format!("{}\u{1f}{}", match_key(&track.title), match_key(&track.artist));
            ids.insert(track.id.clone()) && (name == "\u{1f}" || names.insert(name))
        })
        .collect()
}

// ---------------------------------------------------------------- ids

#[derive(Debug, Clone, PartialEq, Eq)]
enum TrackRef {
    Audius(String),
    AnimeThemes(u64),
}

fn parse_numeric_id(value: &str) -> Option<u64> {
    if value.is_empty() || value.len() > 19 || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse::<u64>().ok().filter(|id| *id > 0)
}

fn valid_audius_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn parse_track_id(id: &str) -> Result<TrackRef, String> {
    let invalid = || "Invalid track id".to_owned();
    let (source, value) = id.split_once(':').ok_or_else(invalid)?;
    match source {
        SOURCE_AUDIUS if valid_audius_id(value) => Ok(TrackRef::Audius(value.to_owned())),
        SOURCE_ANIMETHEMES => parse_numeric_id(value).map(TrackRef::AnimeThemes).ok_or_else(invalid),
        SOURCE_RADIO => Err("Radio stations play their own URL directly".to_owned()),
        SOURCE_YOUTUBE => Err("YouTube songs play in YouTube's own player".to_owned()),
        _ => Err(invalid()),
    }
}

// ---------------------------------------------------------------- JSON helpers

/// A trimmed, non-empty string field. Numbers are accepted too.
fn text(value: &Value, key: &str) -> Option<String> {
    match value.get(key)? {
        Value::String(text) => {
            let text = text.trim();
            (!text.is_empty()).then(|| text.to_owned())
        }
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn number(value: &Value, key: &str) -> Option<f64> {
    match value.get(key)? {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
    .filter(|number: &f64| number.is_finite())
}

/// Booleans as APIs write them: true/false, 1/0 or "1"/"true".
fn flag(value: &Value, key: &str) -> Option<bool> {
    match value.get(key)? {
        Value::Bool(flag) => Some(*flag),
        Value::Number(number) => number.as_i64().map(|number| number != 0),
        Value::String(text) => match text.trim() {
            "1" | "true" => Some(true),
            "0" | "false" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

fn positive_duration(value: &Value, key: &str) -> Option<f64> {
    number(value, key).filter(|seconds| *seconds > 0.0)
}

fn array<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// The URL when it is an absolute https URL with a host and no credentials.
fn https_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.len() > 4096 {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    (url.scheme() == "https"
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none())
    .then(|| url.to_string())
}

fn https_field(value: &Value, key: &str) -> Option<String> {
    text(value, key).and_then(|raw| https_url(&raw))
}

// ---------------------------------------------------------------- HTTP

static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static IMAGE_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn https_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let url = attempt.url();
        if attempt.previous().len() > MAX_REDIRECTS
            || url.scheme() != "https"
            || !url.username().is_empty()
            || url.password().is_some()
        {
            attempt.stop()
        } else {
            attempt.follow()
        }
    })
}

fn client() -> Result<&'static reqwest::Client, String> {
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(UA)
                .https_only(true)
                .timeout(REQUEST_TIMEOUT)
                .connect_timeout(CONNECT_TIMEOUT)
                .redirect(https_redirects())
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| format!("Music HTTP client could not be initialized: {error}"))
}

fn image_client() -> Result<&'static reqwest::Client, String> {
    IMAGE_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(UA)
                .https_only(true)
                .timeout(REQUEST_TIMEOUT)
                .connect_timeout(CONNECT_TIMEOUT)
                .redirect(reqwest::redirect::Policy::custom(|attempt| {
                    if attempt.previous().len() <= MAX_REDIRECTS && validate_image_url(attempt.url().as_str()).is_ok() {
                        attempt.follow()
                    } else {
                        attempt.stop()
                    }
                }))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(|error| format!("Music image client could not be initialized: {error}"))
}

fn content_type(response: &reqwest::Response) -> String {
    response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase()
}

async fn read_limited(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    if response.content_length().is_some_and(|length| length > limit as u64) {
        return Err(format!("Response exceeds the {} MiB size limit", limit / (1024 * 1024)));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if body.len().saturating_add(chunk.len()) > limit {
            return Err(format!("Response exceeds the {} MiB size limit", limit / (1024 * 1024)));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// GET a JSON document. `Ok(None)` for HTTP 404. A browser challenge, an
/// error status or a non-JSON body is an error: the source is unavailable.
async fn get_json_or_404(url: Url) -> Result<Option<Value>, String> {
    let host = url.host_str().unwrap_or("source").to_owned();
    let response = client()?
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| format!("{host}: {error}"))?;
    read_json(&host, response).await
}

async fn read_json(host: &str, response: reqwest::Response) -> Result<Option<Value>, String> {
    if is_cloudflare_challenge(&response) {
        return Err(format!("{host} answered with a browser challenge"));
    }
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(format!("{host} answered HTTP {}", status.as_u16()));
    }
    let kind = content_type(&response);
    if !kind.is_empty() && !kind.contains("json") {
        return Err(format!("{host} answered with {kind} instead of JSON"));
    }
    let body = read_limited(response, MAX_JSON_BYTES).await.map_err(|error| format!("{host}: {error}"))?;
    serde_json::from_slice(&body).map(Some).map_err(|_| format!("{host} returned malformed JSON"))
}

async fn get_json(url: Url) -> Result<Value, String> {
    let host = url.host_str().unwrap_or("source").to_owned();
    get_json_or_404(url).await?.ok_or_else(|| format!("{host} answered HTTP 404"))
}

fn build_url(base: &str, path: &str, params: &[(&str, &str)]) -> Result<Url, String> {
    Url::parse_with_params(&format!("{base}{path}"), params).map_err(|error| error.to_string())
}

// ---------------------------------------------------------------- images

/// Any public https host, port 443, no credentials, no IP literals and no
/// single-label or local names.
fn validate_image_url(raw: &str) -> Result<Url, String> {
    let unsupported = || "Unsupported image URL".to_owned();
    if raw.is_empty() || raw.len() > 2048 {
        return Err(unsupported());
    }
    let url = Url::parse(raw).map_err(|_| unsupported())?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
    {
        return Err(unsupported());
    }
    let host = url.host_str().ok_or_else(unsupported)?.to_ascii_lowercase();
    let host = host.trim_end_matches('.');
    let ip_literal = host.starts_with('[') || host.parse::<std::net::IpAddr>().is_ok();
    let local = !host.contains('.')
        || [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".onion"]
            .iter()
            .any(|suffix| host.ends_with(suffix));
    if ip_literal || local {
        return Err(unsupported());
    }
    Ok(url)
}

async fn fetch_image(url: Url) -> Result<(String, Vec<u8>), String> {
    let response = image_client()?.get(url).header(reqwest::header::ACCEPT, "image/*").send().await.map_err(|error| error.to_string())?;
    if is_cloudflare_challenge(&response) {
        return Err("The image host answered with a browser challenge".to_owned());
    }
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }
    let mime = content_type(&response);
    let mime = mime.split(';').next().unwrap_or("").trim().to_owned();
    if !mime.starts_with("image/") {
        return Err(format!("Unexpected image content type: {mime}"));
    }
    let bytes = read_limited(response, IMAGE_MAX_BYTES).await?;
    if bytes.is_empty() {
        return Err("The image response was empty".to_owned());
    }
    Ok((mime, bytes))
}


#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: &str, title: &str, artist: &str) -> MusicTrack {
        MusicTrack {
            id: id.into(),
            source: "audius".into(),
            title: title.into(),
            artist: artist.into(),
            album: None,
            artwork: None,
            duration_seconds: None,
            full_length: true,
            explicit: false,
            extra: None,
            anime: None,
            downloadable: false,
        }
    }

    #[test]
    fn parses_valid_track_ids() {
        assert_eq!(parse_track_id("audius:P9V6X"), Ok(TrackRef::Audius("P9V6X".into())));
        assert_eq!(parse_track_id("animethemes:4211"), Ok(TrackRef::AnimeThemes(4211)));
    }

    #[test]
    fn rejects_invalid_track_ids() {
        for id in [
            "",
            "deezer:3135556",
            "animethemes:",
            "animethemes:0",
            "animethemes:12a",
            "animethemes: 12",
            "animethemes:-1",
            "animethemes:99999999999999999999",
            "audius:",
            "audius:abc/def",
            "audius:abc?x=1",
            "audius:../../x",
            "audius:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "animethemes:x",
            "animethemes:1.5",
            "youtube:abc",
            "AUDIUS:abc",
            "radio:78012206-1aa1-11e9-a80b-52543be04c81",
        ] {
            assert!(parse_track_id(id).is_err(), "{id} should be rejected");
        }
    }

    #[test]
    fn https_filter_keeps_only_secure_urls() {
        assert_eq!(https_url("https://cdn.example.com/a.mp3").as_deref(), Some("https://cdn.example.com/a.mp3"));
        assert!(https_url("http://cdn.example.com/a.mp3").is_none());
        assert!(https_url("https://user:pw@cdn.example.com/a.mp3").is_none());
        assert!(https_url("ftp://cdn.example.com/a").is_none());
        assert!(https_url("javascript:alert(1)").is_none());
        assert!(https_url("not a url").is_none());
        assert!(https_url("").is_none());
    }

    #[test]
    fn image_url_validation() {
        for ok in [
            "https://i.ytimg.com/vi/x1FV6IrjZCY/hqdefault.jpg",
            "https://v.monophonic.digital/content/Qm/1000x1000.jpg",
            "https://v.animethemes.moe/image.png",
            "https://mangoradio.de/logo.webp",
            "https://example.com:443/a.png",
        ] {
            assert!(validate_image_url(ok).is_ok(), "{ok} should be allowed");
        }
        for bad in [
            "http://i.ytimg.com/a.jpg",
            "https://example.com:8443/a.png",
            "https://user@example.com/a.png",
            "https://user:pw@example.com/a.png",
            "https://127.0.0.1/a.png",
            "https://127.1/a.png",
            "https://[::1]/a.png",
            "https://10.0.0.5/a.png",
            "https://localhost/a.png",
            "https://router.local/a.png",
            "https://printer/a.png",
            "https://foo.localhost/a.png",
            "file:///etc/passwd",
            "data:image/png;base64,AAAA",
            "",
        ] {
            assert!(validate_image_url(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn frames_image_bytes_like_scrape() {
        let framed = frame_image_bytes("image/png", vec![1, 2, 3]);
        assert_eq!(framed[0] as usize, "image/png".len());
        assert_eq!(&framed[1..10], b"image/png");
        assert_eq!(&framed[10..], &[1, 2, 3]);
    }

    #[test]
    fn country_codes_are_normalized() {
        assert_eq!(normalize_country_code(" eg ").as_deref(), Some("EG"));
        assert!(normalize_country_code("EGY").is_none());
        assert!(normalize_country_code("E1").is_none());
        assert!(normalize_country_code("").is_none());
    }

    #[test]
    fn dedupes_tracks_by_id_and_name() {
        let tracks = vec![
            track("audius:1", "Blue Bird", "Ikimono-gakari"),
            track("audius:1", "Other", "Other"),
            track("audius:2", "Blue  Bird!", "ikimono gakari"),
            track("audius:3", "Silhouette", "KANA-BOON"),
        ];
        let ids: Vec<_> = dedupe_tracks(tracks).into_iter().map(|track| track.id).collect();
        assert_eq!(ids, ["audius:1", "audius:3"]);
    }

    #[test]
    fn json_helpers_tolerate_odd_shapes() {
        let value = serde_json::json!({"a": "  x ", "b": 5, "c": "", "d": null, "e": "1", "f": [1]});
        assert_eq!(text(&value, "a").as_deref(), Some("x"));
        assert_eq!(text(&value, "b").as_deref(), Some("5"));
        assert!(text(&value, "c").is_none());
        assert!(text(&value, "d").is_none());
        assert!(text(&value, "f").is_none());
        assert_eq!(flag(&value, "e"), Some(true));
        assert_eq!(flag(&value, "b"), Some(true));
        assert!(array(&value, "a").is_empty());
        assert_eq!(array(&value, "f").len(), 1);
    }

    #[test]
    fn serializes_contract_in_camel_case() {
        let json = serde_json::to_value(track("audius:1", "t", "a")).unwrap();
        assert!(json.get("durationSeconds").is_some());
        assert!(json.get("fullLength").is_some());
        let lyric = serde_json::to_value(LyricLine {
            time_ms: 5,
            text: "x".into(),
            end_ms: Some(9),
            words: vec![LyricWord { start_ms: 5, end_ms: 9, text: "x".into() }],
        })
        .unwrap();
        assert_eq!(lyric["timeMs"], 5);
        assert_eq!(lyric["words"][0]["startMs"], 5);
    }

    #[tokio::test]
    #[ignore = "hits the live APIs"]
    async fn live_home_and_search() {
        let home = music_home(Some("EG".into()), None, None).await.unwrap();
        for section in &home.sections {
            println!("home {}: {} tracks, {} stations", section.id, section.tracks.len(), section.stations.len());
        }
        println!("home unavailable: {:?}", home.unavailable);
        for query in ["naruto", "عمرو دياب"] {
            let result = music_search(query.into(), None, Some("SA".into()), None).await.unwrap();
            let count = |source: &str| result.tracks.iter().filter(|track| track.source == source).count();
            println!(
                "search {query}: youtube {}, audius {}, animethemes {}, radio {}, unavailable {:?}",
                count("youtube"),
                count("audius"),
                count("animethemes"),
                result.stations.len(),
                result.unavailable
            );
            for source in ["audius", "animethemes"] {
                if let Some(track) = result.tracks.iter().find(|track| track.source == source) {
                    println!("  sample {source}: {track:?}");
                    match music_stream(track.id.clone(), Some(track.title.clone()), track.anime.clone()).await {
                        Ok(stream) => println!("  stream {source}: {} {:?}", &stream.url[..stream.url.len().min(90)], stream.mime),
                        Err(error) => println!("  stream {source} failed: {error}"),
                    }
                    if let Some(artwork) = &track.artwork {
                        let checked = validate_image_url(artwork).map(|url| async move { fetch_image(url).await });
                        match checked {
                            Ok(fetch) => match fetch.await {
                                Ok((mime, bytes)) => println!("  artwork {source}: {mime} {} bytes", bytes.len()),
                                Err(error) => println!("  artwork {source} failed: {error}"),
                            },
                            Err(error) => println!("  artwork {source} rejected: {error}"),
                        }
                    }
                }
            }
            if let Some(station) = result.stations.first() {
                println!("  sample radio: {station:?}");
            }
        }
    }

    #[tokio::test]
    #[ignore = "hits the live APIs"]
    async fn live_anime_themes_for_title() {
        match music_anime_themes("Naruto".into()).await {
            Ok(tracks) => {
                println!("anime themes for Naruto: {}", tracks.len());
                for track in tracks.iter().take(4) {
                    println!("  {track:?}");
                }
            }
            Err(error) => println!("anime themes unavailable: {error}"),
        }
    }

    #[tokio::test]
    #[ignore = "hits the live APIs"]
    async fn live_lyrics() {
        let found = music_lyrics("Blue Bird".into(), "Ikimono-gakari".into(), None, None).await.unwrap();
        let found = found.expect("LRCLIB should know Blue Bird");
        println!(
            "lyrics: synced {:?} lines, plain {:?} chars, instrumental {}",
            found.synced.as_ref().map(Vec::len),
            found.plain.as_ref().map(String::len),
            found.instrumental
        );
        let missing = music_lyrics("zzqx no such song 9137".into(), "nobody 4471".into(), None, None).await.unwrap();
        assert!(missing.is_none());
    }
}

/// Debug builds only: the desktop island's steps, written to the dev log so
/// a window that doesn't appear can be traced. Release builds ignore it.
#[tauri::command]
pub fn music_island_trace(message: String) {
    if cfg!(debug_assertions) {
        let message: String = message.chars().take(300).collect();
        eprintln!("[music-island] {message}");
    }
}
