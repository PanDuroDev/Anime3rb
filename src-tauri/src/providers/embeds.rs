//! Pulls the direct stream out of third-party embed pages, so the app's own
//! player can play servers that a site only offers as iframes.
//!
//! Most file hosts (vidtube, okstream, updown, uqload, streamhide, ...) serve
//! a JW Player page whose setup script is packed with Dean Edwards' packer;
//! unpacking it is plain string substitution and yields the `sources` list.
//! Streamtape writes its link into `#robotlink`. Hosts that answer with a
//! browser check, or that only ship a single-page app, are left as embeds.
//!
//! Embed pages refuse the webview's own Referer (vidtube shows an empty page,
//! streamtape a 404), which is why those iframes stay black in the app. The
//! page is fetched here with the provider's Referer instead, and an HLS stream
//! is played through [`stream_media`], which adds the embed host's Referer to
//! every playlist and segment request.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

use regex::Regex;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PAGE_MAX_BYTES: usize = 3 * 1024 * 1024;
const MEDIA_MAX_BYTES: usize = 32 * 1024 * 1024;
/// Signed stream URLs from these hosts last about a day; a grant outlives a
/// long movie with room to spare.
const GRANT_TTL: Duration = Duration::from_secs(12 * 60 * 60);
const MAX_GRANTS: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedStream {
    pub url: String,
    pub hls: bool,
    /// Present when the stream is played through [`stream_media`].
    pub referer: Option<String>,
}

fn public_host(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    !(host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".lan")
        || host.contains(':')
        || host.parse::<std::net::IpAddr>().is_ok()
        || !host.contains('.'))
}

/// HTTPS on the default port, a public DNS name, no credentials.
pub(crate) fn safe_url(value: &str) -> Option<reqwest::Url> {
    let value = value.trim().replace("\\/", "/");
    let value = if value.starts_with("//") { format!("https:{value}") } else { value };
    let url = reqwest::Url::parse(&value).ok()?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || !public_host(url.host_str()?)
    {
        return None;
    }
    Some(url)
}

/// SSL2BUY EMEA RSA Domain Validation Secure Server CA, issued by Sectigo
/// Public Server Authentication Root R46 (valid to 2034-07-30), from
/// http://crt.sectigo.com/SSL2BUYEMEARSADomainValidationSecureServerCA.crt.
const MISSING_INTERMEDIATES: &[u8] = include_bytes!("../../certs/ssl2buy-emea-rsa-dv-ca.pem");

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            let mut builder = reqwest::Client::builder().user_agent(UA);
            // Akwam's file hosts (*.dl365s.com) send only their leaf
            // certificate. Browsers fetch the missing intermediate; rustls
            // does not, so the public intermediate ships with the app.
            if let Ok(certificate) = reqwest::Certificate::from_pem(MISSING_INTERMEDIATES) {
                builder = builder.add_root_certificate(certificate);
            }
            builder
                // Hosts bounce between mirror domains (d0o0d -> playmogo,
                // streamtape -> tapecontent); never to a private address.
                .redirect(reqwest::redirect::Policy::custom(|attempt| {
                    if attempt.previous().len() >= 5 || safe_url(attempt.url().as_str()).is_none() {
                        attempt.stop()
                    } else {
                        attempt.follow()
                    }
                }))
                .connect_timeout(Duration::from_secs(6))
                .timeout(Duration::from_secs(25))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

// --- Dean Edwards' packer -------------------------------------------------

fn packer_word(mut number: usize, radix: usize) -> String {
    let mut out = Vec::new();
    loop {
        let digit = number % radix;
        out.push(if digit > 35 {
            char::from_u32(digit as u32 + 29).unwrap_or('?')
        } else {
            char::from_digit(digit as u32, 36).unwrap_or('?')
        });
        number /= radix;
        if number == 0 {
            break;
        }
    }
    out.iter().rev().collect()
}

/// Every `eval(function(p,a,c,k,e,d){...}('payload',radix,count,'words'.split('|')...))`
/// block in the page, unpacked.
pub(crate) fn unpack_all(html: &str) -> Vec<String> {
    static PACKER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)\}\('((?:[^'\\]|\\.)*)',\s*(\d+),\s*(\d+),\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)")
            .expect("valid packer pattern")
    });
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b\w+\b").expect("valid word pattern"));
    let mut out = Vec::new();
    for caps in PACKER.captures_iter(html) {
        let payload = caps[1].replace("\\'", "'").replace("\\\\", "\\");
        let (Ok(radix), Ok(count)) = (caps[2].parse::<usize>(), caps[3].parse::<usize>()) else {
            continue;
        };
        if !(2..=62).contains(&radix) || count > 20_000 {
            continue;
        }
        let words: Vec<&str> = caps[4].split('|').collect();
        let mut dict = HashMap::with_capacity(count);
        for index in 0..count {
            let key = packer_word(index, radix);
            let value = words.get(index).copied().filter(|value| !value.is_empty());
            dict.insert(key.clone(), value.map(str::to_owned).unwrap_or(key));
        }
        out.push(
            WORD.replace_all(&payload, |m: &regex::Captures<'_>| {
                dict.get(&m[0]).cloned().unwrap_or_else(|| m[0].to_owned())
            })
            .into_owned(),
        );
    }
    out
}

// --- Extraction -----------------------------------------------------------

fn is_hls(url: &reqwest::Url) -> bool {
    url.path().to_ascii_lowercase().contains(".m3u8")
}

fn is_video_file(url: &reqwest::Url) -> bool {
    let path = url.path().to_ascii_lowercase();
    path.ends_with(".mp4") || path.ends_with(".webm") || path.ends_with(".m4v")
}

/// Streamtape writes the real link into `#robotlink` (the other `*link`
/// elements are decoys): `'//st' + ('xcdreamtape.cc/get_video?...').substring(2).substring(1)`.
fn streamtape_link(html: &str) -> Option<reqwest::Url> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r#"getElementById\('robotlink'\)\.innerHTML\s*=\s*['"]([^'"]*)['"]\s*\+\s*\(?\s*['"]([^'"]+)['"]\s*\)?((?:\.substring\(\d+\))*)"#,
    )
    .expect("valid Streamtape pattern"));
    static SKIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+").expect("valid number pattern"));
    let caps = LINK.captures(html)?;
    let mut tail: &str = &caps[2];
    for skip in SKIP.find_iter(&caps[3]) {
        let skip: usize = skip.as_str().parse().ok()?;
        tail = tail.get(skip..)?;
    }
    let mut url = safe_url(&format!("{}{}", &caps[1], tail))?;
    if !url.path().ends_with("/get_video") {
        return None;
    }
    url.query_pairs_mut().append_pair("stream", "1");
    Some(url)
}

/// The first playable stream named by a player setup script.
fn stream_in_script(script: &str) -> Option<reqwest::Url> {
    static PATTERNS: LazyLock<[Regex; 4]> = LazyLock::new(|| [
        r#"sources\s*:\s*\[\s*\{\s*(?:file|src)\s*:\s*["']([^"']+)["']"#,
        r#"sources\s*:\s*\[\s*["']([^"']+)["']"#,
        r#"(?:file|src|hls\d?)["']?\s*:\s*["']((?:https?:)?//[^"']+\.(?:m3u8|mp4)[^"']*)["']"#,
        r#"MDCore\.wurl\s*=\s*["']([^"']+)["']"#,
    ]
    .map(|source| Regex::new(source).expect("valid player pattern")));
    for pattern in PATTERNS.iter() {
        for caps in pattern.captures_iter(script) {
            if let Some(url) = safe_url(&caps[1]).filter(|url| is_hls(url) || is_video_file(url)) {
                return Some(url);
            }
        }
    }
    None
}

pub(crate) fn extract_stream(html: &str) -> Option<reqwest::Url> {
    if let Some(url) = streamtape_link(html) {
        return Some(url);
    }
    let unpacked = unpack_all(html);
    // Prefer HLS when a page lists both an HLS master and a file.
    let candidates: Vec<reqwest::Url> = unpacked
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(html))
        .filter_map(stream_in_script)
        .collect();
    candidates
        .iter()
        .find(|url| is_hls(url))
        .or_else(|| candidates.first())
        .cloned()
}

fn origin_referer(url: &reqwest::Url) -> String {
    format!("{}://{}/", url.scheme(), url.host_str().unwrap_or_default())
}

async fn read_limited(response: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    if response.content_length().is_some_and(|length| length > max as u64) {
        return Err("response too large".to_owned());
    }
    let mut response = response;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        body.extend_from_slice(&chunk);
        if body.len() > max {
            return Err("response too large".to_owned());
        }
    }
    Ok(body)
}

/// Checks that the stream answers. HLS is always played through
/// [`stream_media`] with the embed host as Referer (its CDN hosts rotate and
/// are not on the webview's connect-src list); a file must play without a
/// Referer, because the native video element cannot set one.
async fn verify(stream: reqwest::Url, embed: &reqwest::Url) -> Option<ResolvedStream> {
    let referer = origin_referer(embed);
    if is_hls(&stream) {
        let response = client()
            .ok()?
            .get(stream.clone())
            .header("referer", &referer)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        let body = read_limited(response, 1024 * 1024).await.ok()?;
        if !body.trim_ascii_start().starts_with(b"#EXTM3U") {
            return None;
        }
        grant(&stream, &referer);
        grant_playlist_hosts(&stream, &body, &referer);
        return Some(ResolvedStream { url: stream.to_string(), hls: true, referer: Some(referer) });
    }
    let response = client()
        .ok()?
        .get(stream.clone())
        .header("range", "bytes=0-1")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    let status = response.status().as_u16();
    let video = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("video/") || value.starts_with("application/octet-stream"));
    ((status == 200 || status == 206) && video).then(|| ResolvedStream {
        url: stream.to_string(),
        hls: false,
        referer: None,
    })
}

/// Vidara's player page asks its own JSON API for the stream, the same
/// request every visitor's browser makes: `POST /api/stream` with the file
/// code from `/e/<code>`.
fn vidara_file_code(embed: &reqwest::Url) -> Option<String> {
    if !matches!(embed.host_str(), Some("vidara.to" | "www.vidara.to")) {
        return None;
    }
    let mut segments = embed.path_segments()?;
    let (Some("e" | "v" | "embed"), Some(code), None) = (segments.next(), segments.next(), segments.next()) else {
        return None;
    };
    (!code.is_empty() && code.len() <= 64 && code.bytes().all(|byte| byte.is_ascii_alphanumeric()))
        .then(|| code.to_owned())
}

fn vidara_stream(body: &[u8]) -> Option<reqwest::Url> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    safe_url(value.get("streaming_url")?.as_str()?).filter(is_hls)
}

async fn resolve_vidara(embed: &reqwest::Url, code: &str) -> Option<ResolvedStream> {
    let api = embed.join("/api/stream").ok()?;
    let response = client()
        .ok()?
        .post(api)
        .header("referer", embed.as_str())
        .header("origin", origin_referer(embed).trim_end_matches('/'))
        .header("content-type", "application/json")
        .json(&serde_json::json!({ "filecode": code, "device": "desktop", "codecs": ["h264"] }))
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body = read_limited(response, 256 * 1024).await.ok()?;
    verify(vidara_stream(&body)?, embed).await
}

/// Video hosts that closed for good. Their domains still answer now and then,
/// with an error page that would fill the player.
const CLOSED_HOSTS: [&str; 6] = [
    "uptostream.com",
    "openload.co",
    "verystream.com",
    "streamango.com",
    "rapidvideo.com",
    "clipwatching.com",
];

pub(crate) fn closed_host(host: &str) -> bool {
    CLOSED_HOSTS.contains(&host.trim_start_matches("www."))
}

/// Hosts answer 200 for a video they took down. ok.ru puts a notice where the
/// player's options would be; uqload, vidspeed, 1vid and their kind send one
/// sentence instead of the player.
fn video_removed(host: &str, html: &str) -> bool {
    if html.len() < 2048 && html.contains("File is no longer available as it expired or has been deleted") {
        return true;
    }
    host == "ok.ru" && html.contains("vp_video_stub_txt") && !html.contains("data-options")
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Embed {
    /// A stream the app's player can play.
    Stream(ResolvedStream),
    /// Nothing usable was found in the page: keep the iframe.
    Iframe,
    /// The host is closed or says the video is gone.
    Dead,
}

async fn inspect(embed: &reqwest::Url, page_referer: &str) -> Embed {
    if embed.host_str().is_some_and(closed_host) {
        return Embed::Dead;
    }
    resolve(embed, page_referer).await.unwrap_or(Embed::Iframe)
}

/// Fetches an embed page the way the provider's own site loads it.
async fn resolve(embed: &reqwest::Url, page_referer: &str) -> Option<Embed> {
    if let Some(code) = vidara_file_code(embed) {
        return resolve_vidara(embed, &code).await.map(Embed::Stream);
    }
    let response = client()
        .ok()?
        .get(embed.clone())
        .header("referer", page_referer)
        .header("accept", "text/html,application/xhtml+xml,*/*;q=0.8")
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() || response.headers().contains_key("cf-mitigated") {
        return None;
    }
    let landed = response.url().clone();
    let body = read_limited(response, PAGE_MAX_BYTES).await.ok()?;
    let html = String::from_utf8_lossy(&body);
    if video_removed(landed.host_str().unwrap_or_default(), &html) {
        return Some(Embed::Dead);
    }
    let stream = extract_stream(&html)?;
    verify(stream, &landed).await.map(Embed::Stream)
}

// --- Sources ---------------------------------------------------------------

use crate::scrape::parsing::sources::{PlaybackTarget, Source};

/// An embed server whose stream was pulled out of its page, so it plays in
/// the app's own player instead of the host's iframe.
fn own_player_source(embed: &Source, stream: ResolvedStream) -> Source {
    let mime = if stream.hls { "application/vnd.apple.mpegurl" } else { "video/mp4" };
    Source {
        label: embed.label.clone(),
        res: embed.res,
        premium: false,
        src: stream.url.clone(),
        provider_id: embed.provider_id.clone(),
        server_id: embed.server_id.clone(),
        server_name: embed.server_name.clone(),
        target: PlaybackTarget::Direct { url: stream.url },
        mime: Some(mime.to_owned()),
        headers: std::collections::BTreeMap::new(),
        referer: None,
        subtitles: Vec::new(),
        audio_tracks: Vec::new(),
        transcript: None,
        proxied: stream.hls && stream.referer.is_some(),
    }
}

const EMBED_BUDGET: Duration = Duration::from_secs(15);
const SPARE_EMBED_BUDGET: Duration = Duration::from_secs(4);

/// Resolves every embed source at once, loading each embed page with
/// `page_referer` (the provider page that hosts the iframe). Sources whose
/// stream was found come first (direct ones untouched, then HLS, then files)
/// and play in the app's player; the rest stay as iframes so a title never
/// loses a server. Servers known to be dead are dropped, so the list can come
/// back empty.
pub async fn prefer_own_player(sources: Vec<Source>, page_referer: &str) -> Vec<Source> {
    // A title with a direct file is ready to play; its other servers are only
    // spares and must not hold it back.
    let has_direct = sources.iter().any(|source| matches!(source.target, PlaybackTarget::Direct { .. }));
    let budget = if has_direct { SPARE_EMBED_BUDGET } else { EMBED_BUDGET };
    let mut tasks = tokio::task::JoinSet::new();
    for (position, source) in sources.iter().enumerate() {
        if !matches!(source.target, PlaybackTarget::Embed { .. }) {
            continue;
        }
        let Ok(url) = reqwest::Url::parse(&source.src) else { continue };
        let referer = page_referer.to_owned();
        tasks.spawn(async move {
            let resolved = tokio::time::timeout(budget, inspect(&url, &referer))
                .await
                .unwrap_or(Embed::Iframe);
            (position, resolved)
        });
    }
    let mut resolved = vec![Embed::Iframe; sources.len()];
    while let Some(joined) = tasks.join_next().await {
        if let Ok((position, stream)) = joined {
            resolved[position] = stream;
        }
    }
    let mut direct = Vec::new();
    let mut hls = Vec::new();
    let mut files = Vec::new();
    let mut embeds = Vec::new();
    for (source, stream) in sources.into_iter().zip(resolved) {
        match stream {
            Embed::Stream(stream) if stream.hls => hls.push(own_player_source(&source, stream)),
            Embed::Stream(stream) => files.push(own_player_source(&source, stream)),
            Embed::Iframe if matches!(source.target, PlaybackTarget::Direct { .. }) => direct.push(source),
            Embed::Iframe => embeds.push(source),
            Embed::Dead => {}
        }
    }
    direct.into_iter().chain(hls).chain(files).chain(embeds).collect()
}

// --- Stream proxy ---------------------------------------------------------

struct Grant {
    referer: String,
    expires: Instant,
}

fn grants() -> &'static Mutex<HashMap<String, Grant>> {
    static GRANTS: OnceLock<Mutex<HashMap<String, Grant>>> = OnceLock::new();
    GRANTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Lets [`stream_media`] and the `stream` protocol fetch `url`'s host with
/// `referer`. Providers call this for direct files whose CDN checks the Referer.
pub(crate) fn grant(url: &reqwest::Url, referer: &str) {
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else { return };
    let Ok(mut grants) = grants().lock() else { return };
    let now = Instant::now();
    grants.retain(|_, grant| grant.expires > now);
    if grants.len() >= MAX_GRANTS && !grants.contains_key(&host) {
        return;
    }
    grants.insert(host, Grant { referer: referer.to_owned(), expires: now + GRANT_TTL });
}

pub(crate) fn granted_referer(url: &reqwest::Url) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    let grants = grants().lock().ok()?;
    grants
        .get(&host)
        .filter(|grant| grant.expires > Instant::now())
        .map(|grant| grant.referer.clone())
}

/// A playlist may move variants, keys or segments to another CDN host; those
/// hosts inherit the grant of the playlist that named them.
fn grant_playlist_hosts(base: &reqwest::Url, body: &[u8], referer: &str) {
    let text = String::from_utf8_lossy(body);
    static URI_ATTRIBUTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"URI="([^"]+)""#).expect("valid URI pattern"));
    let mut targets: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(str::to_owned)
        .collect();
    targets.extend(URI_ATTRIBUTE.captures_iter(&text).map(|caps| caps[1].to_owned()));
    for target in targets {
        if let Some(url) = base.join(&target).ok().and_then(|url| safe_url(url.as_str())) {
            if url.host_str() != base.host_str() {
                grant(&url, referer);
            }
        }
    }
}

/// The `stream` URI scheme serves a referer-locked video file to the native
/// video element, which cannot send a Referer of its own. The webview asks for
/// `http://stream.localhost/<encoded https URL>` (`stream://localhost/...`
/// on macOS and Linux); only granted hosts are fetched, and every answer is a
/// byte range of at most [`STREAM_CHUNK`] so a two-hour film never sits in
/// memory.
const STREAM_CHUNK: u64 = 4 * 1024 * 1024;

/// The first answer after a start or a seek. The webview sees nothing until a
/// whole answer is here, and it makes several short hops to find a file's
/// index before the first picture, so those hops stay small.
const STREAM_FIRST_CHUNK: u64 = 512 * 1024;

/// Where each file's last answer ended and how large it was allowed to be.
#[derive(Default)]
struct StreamWindows(HashMap<String, (u64, u64)>);

impl StreamWindows {
    /// The most bytes to fetch from `start`: small after a jump, growing
    /// to [`STREAM_CHUNK`] while the file is read straight on.
    fn size(&self, url: &str, start: u64) -> u64 {
        match self.0.get(url) {
            Some((next, size)) if *next == start && start > 0 => (size * 4).min(STREAM_CHUNK),
            _ => STREAM_FIRST_CHUNK,
        }
    }

    fn served(&mut self, url: &str, next: u64, size: u64) {
        if self.0.len() >= MAX_GRANTS && !self.0.contains_key(url) {
            self.0.clear();
        }
        self.0.insert(url.to_owned(), (next, size));
    }
}

fn stream_windows() -> &'static Mutex<StreamWindows> {
    static WINDOWS: OnceLock<Mutex<StreamWindows>> = OnceLock::new();
    WINDOWS.get_or_init(Default::default)
}

fn stream_error(status: u16, message: &str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "text/plain")
        .header("access-control-allow-origin", "*")
        .body(message.as_bytes().to_vec())
        .unwrap_or_default()
}

/// `bytes=N-` or `bytes=N-M` capped to one chunk; anything else starts at 0.
pub(crate) fn chunk_range(header: Option<&str>) -> (u64, u64) {
    let start_end = header
        .and_then(|value| value.trim().strip_prefix("bytes="))
        .and_then(|value| value.split_once('-'))
        .and_then(|(start, end)| {
            let start: u64 = start.trim().parse().ok()?;
            let end = end.trim().parse::<u64>().ok();
            Some((start, end))
        });
    let (start, end) = start_end.unwrap_or((0, None));
    let capped = start.saturating_add(STREAM_CHUNK - 1);
    (start, end.map_or(capped, |end| end.min(capped)).max(start))
}

fn stream_target(path: &str) -> Option<reqwest::Url> {
    let decoded = urlencoding::decode(path.trim_start_matches('/')).ok()?;
    safe_url(&decoded)
}

pub async fn stream_protocol_response(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let Some(url) = stream_target(request.uri().path()) else {
        return stream_error(400, "Unsupported stream URL");
    };
    let Some(referer) = granted_referer(&url) else {
        return stream_error(403, "This stream host was not resolved by the app");
    };
    let range = request
        .headers()
        .get("range")
        .and_then(|value| value.to_str().ok());
    let (start, end) = chunk_range(range);
    let window = stream_windows()
        .lock()
        .map_or(STREAM_FIRST_CHUNK, |windows| windows.size(url.as_str(), start));
    let end = end.min(start.saturating_add(window - 1));
    // One connection to this CDN is slow, several at once are not.
    let mut pieces = tokio::task::JoinSet::new();
    for (index, (from, to)) in split_range(start, end).into_iter().enumerate() {
        let (url, referer) = (url.clone(), referer.clone());
        pieces.spawn(async move { (index, fetch_piece(&url, &referer, from, to).await) });
    }
    let mut answers: Vec<(usize, Result<Piece, String>)> = Vec::new();
    while let Some(joined) = pieces.join_next().await {
        if let Ok((index, answer)) = joined {
            // Nothing can be sent without the first piece.
            if index == 0 {
                if let Err(error) = &answer {
                    return stream_error(502, error);
                }
            }
            answers.push((index, answer));
        }
    }
    answers.sort_by_key(|(index, _)| *index);
    let Some((content_type, total, body)) = join_pieces(answers, start, end) else {
        return stream_error(502, "Stream request failed");
    };
    let last = start + body.len() as u64 - 1;
    if let Ok(mut windows) = stream_windows().lock() {
        windows.served(url.as_str(), last + 1, window);
    }
    tauri::http::Response::builder()
        .status(206)
        .header("content-type", content_type)
        .header("accept-ranges", "bytes")
        .header("access-control-allow-origin", "*")
        .header("content-length", body.len().to_string())
        .header("content-range", format!("bytes {start}-{last}/{total}"))
        .body(body)
        .unwrap_or_else(|_| stream_error(500, "Stream response failed"))
}

const STREAM_PIECE: u64 = 1024 * 1024;

/// `start..=end` in pieces of at most [`STREAM_PIECE`].
fn split_range(start: u64, end: u64) -> Vec<(u64, u64)> {
    let mut pieces = Vec::new();
    let mut from = start;
    while from <= end {
        let to = end.min(from.saturating_add(STREAM_PIECE - 1));
        pieces.push((from, to));
        from = to + 1;
    }
    pieces
}

pub(crate) struct Piece {
    content_type: String,
    /// The size of the whole file, or `*`.
    pub(crate) total: String,
    pub(crate) body: Vec<u8>,
}

/// The unbroken run of bytes from `start`: it ends at the first piece that is
/// missing (past the end of the file, or failed) or came back short.
fn join_pieces(
    answers: Vec<(usize, Result<Piece, String>)>,
    start: u64,
    end: u64,
) -> Option<(String, String, Vec<u8>)> {
    let ranges = split_range(start, end);
    let mut joined: Option<(String, String, Vec<u8>)> = None;
    for (expected, (index, answer)) in answers.into_iter().enumerate() {
        let Ok(piece) = answer else { break };
        if index != expected {
            break;
        }
        let (from, to) = *ranges.get(index)?;
        let whole = piece.body.len() as u64 == to - from + 1;
        match &mut joined {
            Some((_, _, body)) => body.extend_from_slice(&piece.body),
            None => joined = Some((piece.content_type, piece.total, piece.body)),
        }
        if !whole {
            break;
        }
    }
    joined.filter(|(_, _, body)| !body.is_empty())
}

/// Runs `attempt` up to [`STREAM_ATTEMPTS`] times and returns the first
/// success. A failure starts the next attempt at once; an attempt that is only
/// slow keeps running while another starts beside it after `wait`.
async fn first_success<T, F>(wait: Duration, attempt: impl Fn() -> F) -> Result<T, Failure>
where
    T: Send + 'static,
    F: std::future::Future<Output = Result<T, Failure>> + Send + 'static,
{
    let mut running = tokio::task::JoinSet::new();
    let mut last = Failure { message: "Stream request failed".to_owned(), permanent: false };
    for _ in 0..STREAM_ATTEMPTS {
        running.spawn(attempt());
        match tokio::time::timeout(wait, running.join_next()).await {
            Ok(Some(Ok(Ok(value)))) => return Ok(value),
            Ok(Some(Ok(Err(failure)))) if failure.permanent => return Err(failure),
            Ok(Some(Ok(Err(failure)))) => {
                last = failure;
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            _ => {}
        }
    }
    while let Some(joined) = running.join_next().await {
        match joined {
            Ok(Ok(value)) => return Ok(value),
            Ok(Err(failure)) => last = failure,
            Err(_) => {}
        }
    }
    Err(last)
}

struct Failure {
    message: String,
    /// Asking again would get the same answer.
    permanent: bool,
}

/// An answer whose body has begun to arrive.
struct Opened {
    content_type: String,
    total: String,
    first: Vec<u8>,
    rest: reqwest::Response,
}

async fn open_piece(
    client: &'static reqwest::Client,
    url: reqwest::Url,
    referer: String,
    start: u64,
    end: u64,
) -> Result<Opened, Failure> {
    let retry = |message: String| Failure { message, permanent: false };
    let mut request = client.get(url).header("range", format!("bytes={start}-{end}"));
    if !referer.is_empty() {
        request = request.header("referer", referer);
    }
    let mut response = request
        .send()
        .await
        .map_err(|error| retry(format!("Stream request failed: {error}")))?;
    let status = response.status().as_u16();
    if status != 200 && status != 206 {
        return Err(Failure {
            message: format!("Stream request failed with HTTP {status}"),
            permanent: !is_transient(status),
        });
    }
    let headers = response.headers().clone();
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok()).map(str::to_owned);
    let content_type = header("content-type")
        .filter(|value| !value.starts_with("application/octet-stream"))
        .unwrap_or_else(|| "video/mp4".to_owned());
    // ArabSeed's CDN is load balanced and some of its backends ignore Range
    // and start sending the whole file. Such an answer is dropped and asked
    // again; from the start of the file its first chunk is still usable.
    let total = match (status, header("content-range"), response.content_length()) {
        (206, Some(range), _) => range.rsplit('/').next().unwrap_or("*").to_owned(),
        (200, _, Some(total)) if start == 0 && total > 0 => total.to_string(),
        _ => return Err(retry("Stream server ignored the byte range".to_owned())),
    };
    // Backends also answer at once and then send nothing for half a minute,
    // so only the first bytes count as an answer.
    match response.chunk().await {
        Ok(Some(first)) if !first.is_empty() => {
            Ok(Opened { content_type, total, first: first.to_vec(), rest: response })
        }
        Ok(_) => Err(retry("Stream response was empty".to_owned())),
        Err(error) => Err(retry(format!("Stream response could not be read: {error}"))),
    }
}

/// `start..=end` of a video file, or the part of it that arrived. An empty
/// `referer` sends none.
pub(crate) async fn fetch_piece(
    url: &reqwest::Url,
    referer: &str,
    start: u64,
    end: u64,
) -> Result<Piece, String> {
    let client = client()?;
    let opened = first_success(STREAM_HEDGE, || open_piece(client, url.clone(), referer.to_owned(), start, end))
        .await
        .map_err(|failure| failure.message)?;
    let body = read_rest(opened.first, opened.rest, (end - start + 1) as usize, STREAM_STALL).await;
    Ok(Piece { content_type: opened.content_type, total: opened.total, body })
}

const STREAM_ATTEMPTS: usize = 4;

/// Answers normally begin within half a second; after this long another
/// request is started beside the silent one.
const STREAM_HEDGE: Duration = Duration::from_millis(1500);

/// A body that stops arriving for this long is cut off there.
const STREAM_STALL: Duration = Duration::from_secs(3);

/// Answers worth asking again: overloaded or restarting backends.
fn is_transient(status: u16) -> bool {
    status == 429 || status == 408 || (500..=599).contains(&status)
}

/// Reads on until `wanted` bytes are there; the rest is never downloaded. When
/// the server stops halfway, what did arrive is kept: the webview asks for the
/// rest from there.
async fn read_rest(mut body: Vec<u8>, mut response: reqwest::Response, wanted: usize, stall: Duration) -> Vec<u8> {
    body.truncate(wanted);
    while body.len() < wanted {
        match tokio::time::timeout(stall, response.chunk()).await {
            Ok(Ok(Some(chunk))) => body.extend_from_slice(&chunk[..chunk.len().min(wanted - body.len())]),
            _ => break,
        }
    }
    body
}

/// Plays a resolved embed stream: fetches a playlist, key or segment with the
/// Referer of the embed page that produced it. Only hosts granted by
/// [`resolve`] (or named by a playlist fetched here) can be requested.
#[tauri::command]
pub async fn stream_media(url: String, range: Option<String>) -> Result<tauri::ipc::Response, String> {
    let url = safe_url(&url).ok_or_else(|| "Unsupported stream URL".to_owned())?;
    let referer = granted_referer(&url).ok_or_else(|| "This stream host was not resolved by the app".to_owned())?;
    if let Some(range) = &range {
        let valid = range
            .strip_prefix("bytes=")
            .and_then(|value| value.split('-').next())
            .is_some_and(|start| !start.is_empty() && start.chars().all(|c| c.is_ascii_digit()));
        if !valid {
            return Err("Unsupported range header".to_owned());
        }
    }
    fetch_media(&url, &referer, range.as_deref()).await.map(tauri::ipc::Response::new)
}

/// A playlist, key or segment, asked for again after a transient failure.
pub(crate) async fn fetch_media(url: &reqwest::Url, referer: &str, range: Option<&str>) -> Result<Vec<u8>, String> {
    let origin = referer.trim_end_matches('/');
    let client = client()?;
    // Segment hosts reset connections and answer 5xx/429 now and then; hls.js
    // would give up on the whole level, so a transient failure is retried here.
    let mut last_error = String::new();
    let mut body = None;
    for attempt in 0..STREAM_ATTEMPTS {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(250 * attempt as u64)).await;
        }
        let mut request = client
            .get(url.clone())
            .header("referer", referer)
            .header("origin", origin)
            .header("accept", "*/*");
        if let Some(range) = range {
            request = request.header("range", range);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(error) => {
                last_error = format!("Stream request failed: {error}");
                continue;
            }
        };
        let status = response.status();
        if is_transient(status.as_u16()) {
            last_error = format!("Stream request failed with HTTP {status}");
            continue;
        }
        if !status.is_success() {
            return Err(format!("Stream request failed with HTTP {status}"));
        }
        match read_limited(response, MEDIA_MAX_BYTES).await {
            Ok(read) => {
                body = Some(read);
                break;
            }
            Err(error) => last_error = format!("Stream response could not be read: {error}"),
        }
    }
    let body = body.ok_or(last_error)?;
    if body.trim_ascii_start().starts_with(b"#EXTM3U") {
        grant_playlist_hosts(url, &body, referer);
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vidara_embeds_use_their_stream_api() {
        let url = |value: &str| reqwest::Url::parse(value).unwrap();
        assert_eq!(vidara_file_code(&url("https://vidara.to/e/RfCYD1U9LTB2X")).as_deref(), Some("RfCYD1U9LTB2X"));
        assert_eq!(vidara_file_code(&url("https://vidara.to/e/a/b")), None);
        assert_eq!(vidara_file_code(&url("https://evil.example/e/RfCYD1U9LTB2X")), None);
        assert_eq!(
            vidara_stream(br#"{"streaming_url":"https://s11.example/hls/x/master.m3u8?token=t","subtitles":null}"#)
                .map(|url| url.to_string()),
            Some("https://s11.example/hls/x/master.m3u8?token=t".to_owned())
        );
        assert!(vidara_stream(br#"{"streaming_url":"http://s11.example/a.m3u8"}"#).is_none());
        assert!(vidara_stream(b"not json").is_none());
    }

    #[test]
    fn only_overload_answers_are_retried() {
        assert!(is_transient(503) && is_transient(429) && is_transient(408) && is_transient(500));
        assert!(!is_transient(200) && !is_transient(206) && !is_transient(403) && !is_transient(404));
    }

    #[test]
    fn stream_ranges_are_capped_to_one_chunk() {
        assert_eq!(chunk_range(None), (0, STREAM_CHUNK - 1));
        assert_eq!(chunk_range(Some("bytes=0-")), (0, STREAM_CHUNK - 1));
        assert_eq!(chunk_range(Some("bytes=100-199")), (100, 199));
        assert_eq!(chunk_range(Some("bytes=10-999999999")), (10, 10 + STREAM_CHUNK - 1));
        assert_eq!(chunk_range(Some("items=1-2")), (0, STREAM_CHUNK - 1));
    }

    #[test]
    fn stream_answers_start_small_and_grow_while_reading_on() {
        let mut windows = StreamWindows::default();
        let file = "https://cdn.example/a.mp4";
        assert_eq!(windows.size(file, 0), STREAM_FIRST_CHUNK);
        let mut next = 0;
        let mut sizes = Vec::new();
        for _ in 0..4 {
            let size = windows.size(file, next);
            sizes.push(size / 1024);
            next += size;
            windows.served(file, next, size);
        }
        assert_eq!(sizes, [512, 2048, 4096, 4096]);
        // A seek, another file and a fresh start are small again.
        assert_eq!(windows.size(file, next + 1), STREAM_FIRST_CHUNK);
        assert_eq!(windows.size("https://cdn.example/b.mp4", next), STREAM_FIRST_CHUNK);
        assert_eq!(windows.size(file, 0), STREAM_FIRST_CHUNK);
    }

    #[test]
    fn stream_pieces_join_up_to_the_first_gap() {
        let mib = STREAM_PIECE;
        assert_eq!(split_range(5, 5), [(5, 5)]);
        assert_eq!(split_range(10, 10 + 2 * mib), [(10, 9 + mib), (10 + mib, 9 + 2 * mib), (10 + 2 * mib, 10 + 2 * mib)]);
        let piece = |byte: u8, length: u64| {
            Ok(Piece { content_type: "video/mp4".into(), total: "9".into(), body: vec![byte; length as usize] })
        };
        let length = |answers| join_pieces(answers, 0, 3 * mib - 1).map(|(_, _, body)| body.len() as u64);
        assert_eq!(length(vec![(0, piece(1, mib)), (1, piece(2, mib)), (2, piece(3, mib))]), Some(3 * mib));
        // Past the end of the file, or a failed piece: stop before it.
        assert_eq!(length(vec![(0, piece(1, mib)), (1, Err("416".into())), (2, piece(3, mib))]), Some(mib));
        // A short piece is kept, but nothing may follow it.
        assert_eq!(length(vec![(0, piece(1, mib)), (1, piece(2, 7)), (2, piece(3, mib))]), Some(mib + 7));
        assert_eq!(length(vec![(0, piece(1, mib)), (2, piece(3, mib))]), Some(mib));
        assert_eq!(length(vec![(0, Err("x".into()))]), None);
    }

    /// Answers one request with `sent` of a promised 1000 bytes, then goes
    /// quiet without closing.
    async fn stalled_response(sent: usize) -> reqwest::Response {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request).await;
            let _ = socket.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 1000\r\n\r\n").await;
            let _ = socket.write_all(&vec![7u8; sent]).await;
            let _ = socket.flush().await;
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        reqwest::Client::builder().no_proxy().build().unwrap().get(format!("http://{address}/")).send().await.unwrap()
    }

    #[tokio::test]
    async fn a_stalled_video_answer_keeps_what_arrived() {
        let stall = Duration::from_millis(300);
        let response = stalled_response(400).await;
        assert_eq!(read_rest(Vec::new(), response, 1000, stall).await.len(), 400);
        let response = stalled_response(400).await;
        assert_eq!(read_rest(vec![1; 50], response, 100, stall).await.len(), 100);
    }

    #[tokio::test]
    async fn a_silent_backend_is_raced_and_a_final_refusal_is_not_repeated() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let wait = Duration::from_millis(50);
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let started = Instant::now();
        let won = first_success(wait, move || {
            let call = counter.fetch_add(1, Ordering::SeqCst);
            async move {
                if call == 0 {
                    tokio::time::sleep(Duration::from_secs(20)).await;
                }
                Ok(call)
            }
        })
        .await;
        assert!(matches!(won, Ok(1)));
        assert!(started.elapsed() < Duration::from_secs(5));

        // Slow everywhere: the first attempt is still allowed to finish.
        let slow = first_success(wait, || async {
            tokio::time::sleep(Duration::from_millis(600)).await;
            Ok(7)
        })
        .await;
        assert!(matches!(slow, Ok(7)));

        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let refused: Result<(), Failure> = first_success(wait, move || {
            counter.fetch_add(1, Ordering::SeqCst);
            async { Err(Failure { message: "HTTP 404".into(), permanent: true }) }
        })
        .await;
        assert_eq!(refused.err().map(|failure| failure.message).as_deref(), Some("HTTP 404"));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_video_the_host_took_down_is_recognised() {
        let removed = r#"<div class="vp_video_stub_txt">removed</div>"#;
        assert!(video_removed("ok.ru", removed));
        assert!(!video_removed("ok.ru", r#"<div data-options="{}"></div><div class="vp_video_stub_txt"></div>"#));
        assert!(!video_removed("other.example", removed));
        let deleted = "<div>File is no longer available as it expired or has been deleted.</div>";
        assert!(video_removed("uqload.vc", deleted));
        assert!(!video_removed("uqload.vc", &format!("{deleted}{}", "x".repeat(4096))));
    }

    #[tokio::test]
    async fn servers_of_closed_hosts_are_dropped() {
        let url = reqwest::Url::parse("https://uptostream.com/iframe/9f3j8c1cjv6n").unwrap();
        assert_eq!(inspect(&url, "https://myseed.tv/").await, Embed::Dead);
    }

    #[test]
    fn stream_targets_decode_to_safe_https_urls() {
        assert_eq!(
            stream_target("/https%3A%2F%2Fcdn.example%2Fd%2Fvideo.mp4%3Ft%3D1").map(|url| url.to_string()),
            Some("https://cdn.example/d/video.mp4?t=1".to_owned())
        );
        assert!(stream_target("/http%3A%2F%2Fcdn.example%2Fa.mp4").is_none());
        assert!(stream_target("/https%3A%2F%2F127.0.0.1%2Fa.mp4").is_none());
    }

    #[test]
    fn packer_words_match_the_reference_encoder() {
        assert_eq!(packer_word(0, 36), "0");
        assert_eq!(packer_word(35, 36), "z");
        assert_eq!(packer_word(36, 36), "10");
        assert_eq!(packer_word(36, 62), "A");
        assert_eq!(packer_word(61, 62), "Z");
        assert_eq!(packer_word(62, 62), "10");
    }

    #[test]
    fn a_packed_jw_player_setup_yields_its_hls_source() {
        let page = r#"<script>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\b'+c.toString(a)+'\\b','g'),k[c]);return p}('0("1").2({3:[{4:"5://6.7/8/9.a?t=b"}],c:"5://6.7/d.e"});',15,15,'jwplayer|vplayer|setup|sources|file|https|cdn|example|hls2|master|m3u8|abc|image|poster|jpg'.split('|')))</script>"#;
        let unpacked = unpack_all(page);
        assert_eq!(unpacked.len(), 1);
        assert!(unpacked[0].contains(r#"sources:[{file:"https://cdn.example/hls2/master.m3u8?t=abc"}]"#));
        assert_eq!(
            extract_stream(page).map(|url| url.to_string()),
            Some("https://cdn.example/hls2/master.m3u8?t=abc".to_owned())
        );
    }

    #[test]
    fn a_plain_file_source_is_found_and_thumbnails_are_not() {
        let page = r#"jwplayer("x").setup({file:"https://cdn.example/d/abc/video.mp4",image:"https://cdn.example/i/a.jpg"});
            tracks:[{file:"/dl?op=get_slides",kind:"thumbnails"}]"#;
        assert_eq!(
            extract_stream(page).map(|url| url.to_string()),
            Some("https://cdn.example/d/abc/video.mp4".to_owned())
        );
    }

    #[test]
    fn streamtape_uses_the_robotlink_and_skips_decoys() {
        let page = r#"
            document.getElementById('ideoolink').innerHTML = "/str" + ''+ ('xcdbeamtape.cc/get_video?id=A&token=x').substring(1).substring(2);
            document.getElementById('robotlink').innerHTML = '//st'+ ('xcdreamtape.cc/get_video?id=A&expires=1&ip=Z&token=T').substring(2).substring(1);
        "#;
        assert_eq!(
            extract_stream(page).map(|url| url.to_string()),
            Some("https://streamtape.cc/get_video?id=A&expires=1&ip=Z&token=T&stream=1".to_owned())
        );
    }

    #[test]
    fn private_or_plain_http_streams_are_rejected() {
        assert!(extract_stream(r#"sources:[{file:"http://cdn.example/a.m3u8"}]"#).is_none());
        assert!(extract_stream(r#"sources:[{file:"https://127.0.0.1/a.m3u8"}]"#).is_none());
        assert!(extract_stream(r#"sources:[{file:"https://media.localhost/a.m3u8"}]"#).is_none());
    }

    #[test]
    fn playlists_grant_the_hosts_they_name() {
        let base = reqwest::Url::parse("https://a.grant-test.example/hls/master.m3u8").unwrap();
        grant(&base, "https://embed.example/");
        grant_playlist_hosts(
            &base,
            b"#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"https://keys.grant-test.example/k\"\nindex.m3u8\nhttps://b.grant-test.example/seg1.ts\nhttps://127.0.0.1/x.ts\n",
            "https://embed.example/",
        );
        let host = |value: &str| granted_referer(&reqwest::Url::parse(value).unwrap());
        assert_eq!(host("https://b.grant-test.example/seg2.ts").as_deref(), Some("https://embed.example/"));
        assert_eq!(host("https://keys.grant-test.example/k").as_deref(), Some("https://embed.example/"));
        assert_eq!(host("https://other.grant-test.example/x.ts"), None);
    }
}
