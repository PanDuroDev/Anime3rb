use regex::Regex;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::LazyLock;
use serde_json::Value;

use super::super::{pattern, s};
use crate::providers::{AudioTrack, SubtitleTrack, Transcript, TranscriptCue};
use super::urls::{embedded_player_provider, valid_video_source_url, valid_vid3rb_player_url};

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PlaybackTarget {
    Direct { url: String },
    Embed { url: String, provider: String },
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub label: String,
    pub res: Option<u32>,
    pub premium: bool,
    pub src: String,
    pub provider_id: String,
    pub server_id: String,
    pub server_name: String,
    pub target: PlaybackTarget,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub referer: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subtitles: Vec<SubtitleTrack>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio_tracks: Vec<AudioTrack>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript: Option<Transcript>,
    /// HLS that must be loaded through the `stream_media` command, which adds
    /// the embed host Referer the webview cannot send.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub proxied: bool,
}


pub(crate) fn is_premium_source(item: &Value) -> bool {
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


pub(crate) fn source_metadata_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.trim().to_string(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

pub(crate) fn source_resolution(value: Option<&Value>) -> Option<u32> {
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

/// Fall back to a quality written in the label ("[1080p]", "720p HD") when
/// `res` is missing, so the source is not shown as an unknown quality.
pub(crate) fn label_resolution(value: Option<&Value>) -> Option<u32> {
    let label = value?.as_str()?;
    static QUALITY: LazyLock<Regex> = LazyLock::new(|| {
        pattern(r"(?i)(?:^|[^0-9])(2160|1440|1080|720|576|480|360|240)p(?:[^a-z0-9]|$)")
    });
    QUALITY.captures(label)?.get(1)?.as_str().parse().ok()
}

pub(crate) fn source_label(value: Option<&Value>, resolution: Option<u32>) -> String {
    let label = source_metadata_text(value);
    if !label.is_empty() {
        return label;
    }

    resolution
        .map(|value| format!("{}p", value))
        .unwrap_or_else(|| "Unknown quality".to_string())
}


fn normalize_source_mime(value: Option<&Value>) -> Option<String> {
    let raw = value?.as_str()?.trim();
    if raw.is_empty() || raw.len() > 128 {
        return None;
    }
    let mime = raw.split(';').next()?.trim().to_ascii_lowercase();
    let (kind, subtype) = mime.split_once('/')?;
    let valid_token = |part: &str| {
        !part.is_empty()
            && part.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&byte)
            })
    };
    (mime.matches('/').count() == 1 && valid_token(kind) && valid_token(subtype))
        .then_some(mime)
}

fn normalize_source_headers(value: Option<&Value>) -> BTreeMap<String, String> {
    const ALLOWED: &[&str] = &[
        "accept",
        "accept-language",
        "authorization",
        "x-requested-with",
    ];
    let mut headers = BTreeMap::new();
    let Some(values) = value.and_then(Value::as_object) else {
        return headers;
    };

    for (name, raw_value) in values {
        let normalized_name = name.to_ascii_lowercase();
        if !ALLOWED.contains(&normalized_name.as_str()) {
            continue;
        }
        let Some(value) = raw_value.as_str().map(str::trim) else {
            continue;
        };
        if value.is_empty()
            || value.len() > 2048
            || !value.is_ascii()
            || value.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
        {
            continue;
        }
        headers.insert(normalized_name, value.to_owned());
    }
    headers
}

fn normalize_source_referer(value: Option<&Value>) -> Option<String> {
    let referer = value?.as_str()?.trim();
    (!referer.is_empty() && referer.len() <= 2048 && valid_video_source_url(referer))
        .then(|| referer.to_owned())
}

fn source_declares_embed(item: &Value) -> bool {
    let is_embed_value = |value: Option<&Value>| {
        value.and_then(Value::as_str).is_some_and(|kind| {
            matches!(kind.trim().to_ascii_lowercase().as_str(), "embed" | "iframe" | "embedded")
        })
    };

    item.get("embed").and_then(Value::as_bool) == Some(true)
        || item.get("is_embed").and_then(Value::as_bool) == Some(true)
        || is_embed_value(item.get("type"))
        || is_embed_value(item.get("kind"))
        || is_embed_value(item.pointer("/target/type"))
}

fn bounded_track_text(value: Option<&Value>, max: usize) -> String {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= max && !value.chars().any(char::is_control))
        .unwrap_or_default()
        .to_owned()
}

fn normalize_subtitle_tracks(value: Option<&Value>) -> Vec<SubtitleTrack> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let url = bounded_track_text(item.get("url"), 2048);
            if !valid_video_source_url(&url) {
                return None;
            }

            let declared = bounded_track_text(item.get("format"), 32).to_ascii_lowercase();
            let extension = reqwest::Url::parse(&url)
                .ok()
                .and_then(|parsed| parsed.path().rsplit('.').next().map(str::to_ascii_lowercase));
            let format = match declared.as_str() {
                "vtt" | "text/vtt" => "vtt",
                "srt" | "subrip" | "application/x-subrip" => "srt",
                "" => match extension.as_deref() {
                    Some("vtt") => "vtt",
                    Some("srt") => "srt",
                    _ => return None,
                },
                _ => return None,
            };

            let language = bounded_track_text(item.get("language"), 35);
            let label = bounded_track_text(item.get("label"), 120);
            let id = bounded_track_text(item.get("id"), 160);
            Some(SubtitleTrack {
                id: if id.is_empty() { url.clone() } else { id },
                label: if label.is_empty() {
                    if language.is_empty() { "Subtitles".to_owned() } else { language.clone() }
                } else { label },
                language,
                url,
                format: format.to_owned(),
                is_default: item.get("isDefault").and_then(Value::as_bool)
                    .or_else(|| item.get("default").and_then(Value::as_bool))
                    .unwrap_or(false),
            })
        })
        .collect()
}

fn normalize_audio_tracks(value: Option<&Value>) -> Vec<AudioTrack> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, item)| {
            let language = bounded_track_text(item.get("language"), 35);
            let label = bounded_track_text(item.get("label"), 120);
            if label.is_empty() && language.is_empty() {
                return None;
            }
            let id = bounded_track_text(item.get("id"), 160);
            Some(AudioTrack {
                id: if id.is_empty() { format!("audio-{index}") } else { id },
                label: if label.is_empty() { language.clone() } else { label },
                language,
                is_default: item.get("isDefault").and_then(Value::as_bool)
                    .or_else(|| item.get("default").and_then(Value::as_bool))
                    .unwrap_or(false),
            })
        })
        .collect()
}

fn normalize_transcript(value: Option<&Value>) -> Option<Transcript> {
    let value = value?.as_object()?;
    let cues = value
        .get("cues")?
        .as_array()?
        .iter()
        .filter_map(|cue| {
            let start = cue.get("start")?.as_f64()?;
            let end = cue.get("end")?.as_f64()?;
            let text = cue.get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| {
                    !value.is_empty()
                        && value.len() <= 4000
                        && !value.chars().any(|character| character.is_control() && character != '\n' && character != '\t')
                })
                .unwrap_or_default()
                .to_owned();
            (start.is_finite() && end.is_finite() && start >= 0.0 && end > start
                && end <= 172800.0 && !text.is_empty())
                .then_some(TranscriptCue { start, end, text })
        })
        .take(20_000)
        .collect::<Vec<_>>();
    if cues.is_empty() {
        return None;
    }
    let label = bounded_track_text(value.get("label"), 120);
    let language = bounded_track_text(value.get("language"), 35);
    Some(Transcript {
        label: if label.is_empty() { "Transcript".to_owned() } else { label },
        language,
        cues,
    })
}

fn normalized_source_server_id(item: &Value, src: &str) -> Option<String> {
    let explicit = item.get("serverId")
        .or_else(|| item.get("server_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 160
            && !value.chars().any(char::is_control))
        .map(str::to_ascii_lowercase);
    if explicit.is_some() {
        return explicit;
    }

    let url = reqwest::Url::parse(src).ok()?;
    let host = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    })
}

fn normalized_source_server_name(item: &Value, fallback: &str) -> String {
    let raw = item.get("serverName")
        .or_else(|| item.get("server_name"))
        .or_else(|| item.get("server"))
        .and_then(|value| match value {
            Value::String(text) => Some(text.as_str().to_owned()),
            Value::Number(number) => Some(number.to_string()),
            _ => None,
        })
        .unwrap_or_default();
    let cleaned = raw.chars()
        .filter(|character| !character.is_control())
        .take(120)
        .collect::<String>()
        .trim()
        .to_owned();
    if cleaned.is_empty() { fallback.to_owned() } else { cleaned }
}

pub(crate) fn normalize_source(item: &Value) -> Option<Source> {
    let src = s(item.get("src"));
    if src.is_empty() {
        return None;
    }

    let resolution = source_resolution(item.get("res"))
        .or_else(|| label_resolution(item.get("label")));
    let server_id = normalized_source_server_id(item, &src)?;
    let server_name = normalized_source_server_name(item, &server_id);
    let target = if let Some(provider) = embedded_player_provider(&src) {
        PlaybackTarget::Embed { url: src.clone(), provider: provider.to_owned() }
    } else if source_declares_embed(item) {
        // Explicitly tagged but unknown embeds must not fall back to native video playback.
        PlaybackTarget::Embed { url: src.clone(), provider: "unsupported".to_owned() }
    } else {
        PlaybackTarget::Direct { url: src.clone() }
    };
    Some(Source {
        label: source_label(item.get("label"), resolution),
        res: resolution,
        premium: item.get("premium").and_then(Value::as_bool).unwrap_or(false),
        src,
        provider_id: "anime3rb".to_owned(),
        server_id,
        server_name,
        target,
        mime: normalize_source_mime(item.get("mime")),
        headers: normalize_source_headers(item.get("headers")),
        referer: normalize_source_referer(item.get("referer")),
        subtitles: normalize_subtitle_tracks(item.get("subtitles")),
        audio_tracks: normalize_audio_tracks(item.get("audioTracks").or_else(|| item.get("audio_tracks"))),
        transcript: normalize_transcript(item.get("transcript")),
        proxied: false,
    })
}

pub(crate) fn extract_episode_player_url(html: &str) -> Option<String> {
    // Episode markup may contain a plain JSON object or a JSON-escaped object.
    // Match an optional escape before JSON quote delimiters, then normalize escaped
    // slashes before applying the strict Vid3rb URL validator.
    static PLAYER: LazyLock<Regex> =
        LazyLock::new(|| pattern(r#"\\?"video_url\\?"\s*:\s*\\?"(https:[^"]+)"#));
    PLAYER
        .captures(html)
        .and_then(|cap| cap.get(1))
        .map(|value| value.as_str().replace('\\', ""))
        .filter(|url| valid_vid3rb_player_url(url))
}

pub(crate) fn parse_video_sources(body: &str) -> Result<Vec<Source>, String> {
    let value: Value = serde_json::from_str(body)
        .map_err(|error| format!("Could not parse the player source response: {error}"))?;
    let candidates = value
        .as_array()
        .cloned()
        .or_else(|| value.get("sources").and_then(Value::as_array).cloned())
        .or_else(|| value.pointer("/data/sources").and_then(Value::as_array).cloned())
        .or_else(|| value.get("data").and_then(Value::as_array).cloned())
        .or_else(|| value.get("results").and_then(Value::as_array).cloned())
        .ok_or_else(|| "The player response did not contain a source list".to_string())?;

    let playable: Vec<Value> = candidates
        .into_iter()
        .filter(|item| valid_video_source_url(&super::super::s(item.get("src"))))
        .collect();
    if playable.is_empty() {
        return Err("The player returned no supported HTTPS video sources".to_string());
    }

    // A Premium-only response is valid and must not trigger another WebView capture.
    Ok(playable
        .into_iter()
        .filter(|item| !is_premium_source(item))
        .filter_map(|item| normalize_source(&item))
        .collect())
}

/// Read a populated video_sources assignment from the player HTML without relying on
/// a WebView. Parse balanced brackets so nested arrays and quoted brackets are safe.
pub(crate) fn extract_video_sources_from_page(page: &str) -> Option<Vec<Source>> {
    static ASSIGNMENT: LazyLock<Regex> = LazyLock::new(|| pattern(r"\bvideo_sources\s*=\s*\["));
    let bytes = page.as_bytes();
    let mut best: Option<Vec<Source>> = None;

    for matched in ASSIGNMENT.find_iter(page) {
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



#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rejects_malformed_missing_and_unsupported_source_payloads() {
        for body in [
            "not json",
            "null",
            "{}",
            r#"{"sources":"not-an-array"}"#,
            r#"{"data":{"sources":{}}}"#,
            r#"[{"src":null}]"#,
            r#"[{"src":"http://video.example/episode.m3u8"}]"#,
        ] {
            assert!(parse_video_sources(body).is_err(), "unexpectedly accepted: {body}");
        }
    }

    #[test]
    fn keeps_valid_premium_only_responses_as_an_empty_free_source_list() {
        let body = json!([
            {"label": "1080p Premium", "src": "https://video.example/premium.m3u8"},
            {"label": "720p", "premium": true, "src": "https://video.example/flagged.m3u8"}
        ]).to_string();
        assert!(parse_video_sources(&body).unwrap().is_empty());
    }

    #[test]
    fn normalizes_missing_or_unsupported_quality_without_dropping_a_valid_source() {
        let body = json!([
            {"res": {"height": 720}, "src": "https://video.example/auto.m3u8"}
        ]).to_string();
        let parsed = parse_video_sources(&body).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].label, "Unknown quality");
        assert_eq!(parsed[0].res, None);
    }


    #[test]
    fn source_metadata_is_normalized_and_only_allowlisted_headers_survive() {
        let item = json!({
            "src": "https://cdn.provider.example/stream.m3u8",
            "mime": " Application/Vnd.Apple.Mpegurl; charset=utf-8 ",
            "headers": {
                "Accept": "application/vnd.apple.mpegurl",
                "Authorization": "Bearer token",
                "X-Requested-With": "XMLHttpRequest",
                "Host": "attacker.example",
                "Cookie": "session=secret",
                "X-Injected": "not-allowed",
                "Accept-Language": "en\r\nHost: attacker.example"
            },
            "referer": "https://anime3rb.com/watch"
        });
        let parsed = normalize_source(&item).expect("valid source survives");
        assert_eq!(parsed.mime.as_deref(), Some("application/vnd.apple.mpegurl"));
        assert_eq!(parsed.referer.as_deref(), Some("https://anime3rb.com/watch"));
        assert_eq!(parsed.headers.len(), 3);
        assert_eq!(parsed.headers.get("accept").map(String::as_str), Some("application/vnd.apple.mpegurl"));
        assert_eq!(parsed.headers.get("authorization").map(String::as_str), Some("Bearer token"));
        assert_eq!(parsed.headers.get("x-requested-with").map(String::as_str), Some("XMLHttpRequest"));
        assert!(!parsed.headers.contains_key("host"));
        assert!(!parsed.headers.contains_key("cookie"));
        assert!(!parsed.headers.contains_key("x-injected"));
    }

    #[test]
    fn source_metadata_rejects_invalid_mime_and_non_https_referer() {
        let item = json!({
            "src": "https://cdn.provider.example/stream.m3u8",
            "mime": "application/vnd.apple.mpegurl\r\ncontent-type: text/html",
            "headers": {"Authorization": "Bearer\nInjected: yes"},
            "referer": "http://localhost/private"
        });
        let parsed = normalize_source(&item).expect("valid source survives");
        assert_eq!(parsed.mime, None);
        assert!(parsed.headers.is_empty());
        assert_eq!(parsed.referer, None);
    }

    #[test]
    fn marks_only_allowlisted_player_urls_as_embeds() {
        let body = json!([
            { "label": "TopCinema", "src": "https://web.topcinema.cam/embed/film/1" },
            { "label": "720p", "src": "https://cdn.example.test/720.mp4" }
        ]).to_string();
        let parsed = parse_video_sources(&body).unwrap();
        assert_eq!(
            parsed[0].target,
            PlaybackTarget::Embed {
                url: "https://web.topcinema.cam/embed/film/1".to_owned(),
                provider: "filehost".to_owned(),
            }
        );
        assert_eq!(
            parsed[1].target,
            PlaybackTarget::Direct {
                url: "https://cdn.example.test/720.mp4".to_owned(),
            }
        );
    }

    #[test]
    fn an_unapproved_explicit_embed_is_tagged_as_unsupported_not_direct() {
        let body = json!([
            { "type": "embed", "src": "https://attacker.example/embed/1" }
        ]).to_string();
        let parsed = parse_video_sources(&body).unwrap();
        assert_eq!(
            parsed[0].target,
            PlaybackTarget::Embed {
                url: "https://attacker.example/embed/1".to_owned(),
                provider: "unsupported".to_owned(),
            }
        );
    }

    #[test]
    fn parses_provider_supplied_tracks_and_transcript_and_rejects_unsafe_metadata() {
        let item = json!({
            "src": "https://cdn.example.test/video.mp4",
            "subtitles": [
                {"id":"ar-vtt","label":"Arabic","language":"ar","url":"https://cdn.example.test/subtitles/ar.vtt","format":"vtt","isDefault":true},
                {"label":"Unsafe","language":"en","url":"http://localhost/private.srt","format":"srt"},
                {"label":"Unsupported","language":"xx","url":"https://cdn.example.test/track.ass","format":"ass"}
            ],
            "audioTracks": [
                {"id":"ja","label":"Japanese","language":"ja","isDefault":true},
                {"id":"ar","label":"Arabic","language":"ar"}
            ],
            "transcript": {
                "label":"Episode transcript","language":"ar",
                "cues":[
                    {"start":1.25,"end":2.5,"text":"First line"},
                    {"start":4.0,"end":3.0,"text":"Invalid duration"},
                    {"start":3.0,"end":5.0,"text":"Second line"}
                ]
            }
        });
        let parsed = normalize_source(&item).expect("valid video source survives");
        assert_eq!(parsed.subtitles.len(), 1);
        assert_eq!(parsed.subtitles[0].id, "ar-vtt");
        assert_eq!(parsed.subtitles[0].format, "vtt");
        assert!(parsed.subtitles[0].is_default);
        assert_eq!(parsed.audio_tracks.len(), 2);
        assert_eq!(parsed.audio_tracks[0].language, "ja");
        let transcript = parsed.transcript.expect("valid transcript is retained");
        assert_eq!(transcript.cues.len(), 2);
        assert_eq!(transcript.cues[0].text, "First line");
    }

    #[test]
    fn source_without_track_metadata_keeps_empty_track_collections() {
        let parsed = normalize_source(&json!({
            "src": "https://cdn.example.test/video.mp4"
        })).expect("valid video source survives");
        assert!(parsed.subtitles.is_empty());
        assert!(parsed.audio_tracks.is_empty());
        assert!(parsed.transcript.is_none());
    }


    #[test]
    fn preserves_explicit_server_identity_and_normalizes_server_names() {
        let parsed = normalize_source(&json!({
            "src": "https://cdn.example.test:8443/video.m3u8",
            "serverId": "Primary-Edge",
            "serverName": "  Primary CDN  "
        })).expect("valid source survives");
        assert_eq!(parsed.provider_id, "anime3rb");
        assert_eq!(parsed.server_id, "primary-edge");
        assert_eq!(parsed.server_name, "Primary CDN");
    }

    #[test]
    fn derives_server_identity_from_the_full_https_host_and_port() {
        let parsed = normalize_source(&json!({
            "src": "https://cdn.example.test:8443/video.m3u8"
        })).expect("valid source survives");
        assert_eq!(parsed.server_id, "cdn.example.test:8443");
        assert_eq!(parsed.server_name, "cdn.example.test:8443");
    }

    #[test]
    fn preserves_the_existing_serialized_frontend_source_shape() {
        let body = r#"[{"label":"720p","res":"720","premium":false,"src":"https://video.example/720.m3u8"}]"#;
        let parsed = parse_video_sources(body).unwrap();
        assert_eq!(
            serde_json::to_value(&parsed[0]).unwrap(),
            json!({
                "label": "720p",
                "res": 720,
                "premium": false,
                "src": "https://video.example/720.m3u8",
                "providerId": "anime3rb",
                "serverId": "video.example",
                "serverName": "video.example",
                "target": {
                    "type": "direct",
                    "url": "https://video.example/720.m3u8"
                }
            })
        );
    }
}
