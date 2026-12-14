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
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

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
fn safe_url(value: &str) -> Option<reqwest::Url> {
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

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(UA)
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
    let pattern = regex::Regex::new(
        r"(?s)\}\('((?:[^'\\]|\\.)*)',\s*(\d+),\s*(\d+),\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)",
    )
    .expect("valid packer pattern");
    let word = regex::Regex::new(r"\b\w+\b").expect("valid word pattern");
    let mut out = Vec::new();
    for caps in pattern.captures_iter(html) {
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
            word.replace_all(&payload, |m: &regex::Captures<'_>| {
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
    let pattern = regex::Regex::new(
        r#"getElementById\('robotlink'\)\.innerHTML\s*=\s*['"]([^'"]*)['"]\s*\+\s*\(?\s*['"]([^'"]+)['"]\s*\)?((?:\.substring\(\d+\))*)"#,
    )
    .ok()?;
    let caps = pattern.captures(html)?;
    let mut tail: &str = &caps[2];
    for skip in regex::Regex::new(r"\d+").ok()?.find_iter(&caps[3]) {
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
    let patterns = [
        r#"sources\s*:\s*\[\s*\{\s*(?:file|src)\s*:\s*["']([^"']+)["']"#,
        r#"sources\s*:\s*\[\s*["']([^"']+)["']"#,
        r#"(?:file|src|hls\d?)["']?\s*:\s*["']((?:https?:)?//[^"']+\.(?:m3u8|mp4)[^"']*)["']"#,
        r#"MDCore\.wurl\s*=\s*["']([^"']+)["']"#,
    ];
    for pattern in patterns {
        let Ok(re) = regex::Regex::new(pattern) else { continue };
        for caps in re.captures_iter(script) {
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

/// Fetches an embed page the way the provider's own site loads it and returns
/// a stream the app's player can play, or `None` to keep the iframe.
pub async fn resolve(embed: &reqwest::Url, page_referer: &str) -> Option<ResolvedStream> {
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
    let stream = extract_stream(&html)?;
    verify(stream, &landed).await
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

/// Resolves every embed source at once, loading each embed page with
/// `page_referer` (the provider page that hosts the iframe). Sources whose
/// stream was found come first (direct ones untouched, then HLS, then files)
/// and play in the app's player; the rest stay as iframes so a title never
/// loses a server.
pub async fn prefer_own_player(sources: Vec<Source>, page_referer: &str) -> Vec<Source> {
    let mut tasks = tokio::task::JoinSet::new();
    for (position, source) in sources.iter().enumerate() {
        if !matches!(source.target, PlaybackTarget::Embed { .. }) {
            continue;
        }
        let Ok(url) = reqwest::Url::parse(&source.src) else { continue };
        let referer = page_referer.to_owned();
        tasks.spawn(async move {
            let resolved = tokio::time::timeout(Duration::from_secs(15), resolve(&url, &referer))
                .await
                .ok()
                .flatten();
            (position, resolved)
        });
    }
    let mut resolved: Vec<Option<ResolvedStream>> = vec![None; sources.len()];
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
            Some(stream) if stream.hls => hls.push(own_player_source(&source, stream)),
            Some(stream) => files.push(own_player_source(&source, stream)),
            None if matches!(source.target, PlaybackTarget::Direct { .. }) => direct.push(source),
            None => embeds.push(source),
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

fn grant(url: &reqwest::Url, referer: &str) {
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else { return };
    let Ok(mut grants) = grants().lock() else { return };
    let now = Instant::now();
    grants.retain(|_, grant| grant.expires > now);
    if grants.len() >= MAX_GRANTS && !grants.contains_key(&host) {
        return;
    }
    grants.insert(host, Grant { referer: referer.to_owned(), expires: now + GRANT_TTL });
}

fn granted_referer(url: &reqwest::Url) -> Option<String> {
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
    let uri_attr = regex::Regex::new(r#"URI="([^"]+)""#).expect("valid URI pattern");
    let mut targets: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(str::to_owned)
        .collect();
    targets.extend(uri_attr.captures_iter(&text).map(|caps| caps[1].to_owned()));
    for target in targets {
        if let Some(url) = base.join(&target).ok().and_then(|url| safe_url(url.as_str())) {
            if url.host_str() != base.host_str() {
                grant(&url, referer);
            }
        }
    }
}

/// Plays a resolved embed stream: fetches a playlist, key or segment with the
/// Referer of the embed page that produced it. Only hosts granted by
/// [`resolve`] (or named by a playlist fetched here) can be requested.
#[tauri::command]
pub async fn stream_media(url: String, range: Option<String>) -> Result<tauri::ipc::Response, String> {
    let url = safe_url(&url).ok_or_else(|| "Unsupported stream URL".to_owned())?;
    let referer = granted_referer(&url).ok_or_else(|| "This stream host was not resolved by the app".to_owned())?;
    let origin = referer.trim_end_matches('/').to_owned();
    let mut request = client()?
        .get(url.clone())
        .header("referer", &referer)
        .header("origin", origin)
        .header("accept", "*/*");
    if let Some(range) = range {
        let valid = range
            .strip_prefix("bytes=")
            .and_then(|value| value.split('-').next())
            .is_some_and(|start| !start.is_empty() && start.chars().all(|c| c.is_ascii_digit()));
        if !valid {
            return Err("Unsupported range header".to_owned());
        }
        request = request.header("range", range);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("Stream request failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("Stream request failed with HTTP {}", response.status()));
    }
    let body = read_limited(response, MEDIA_MAX_BYTES)
        .await
        .map_err(|error| format!("Stream response could not be read: {error}"))?;
    if body.trim_ascii_start().starts_with(b"#EXTM3U") {
        grant_playlist_hosts(&url, &body, &referer);
    }
    Ok(tauri::ipc::Response::new(body))
}

#[cfg(test)]
mod tests {
    use super::*;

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
