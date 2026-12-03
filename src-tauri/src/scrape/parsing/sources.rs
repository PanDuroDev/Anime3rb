use serde::Serialize;
use serde_json::Value;

use super::super::s;
use super::urls::{valid_video_source_url, valid_vid3rb_player_url};

#[derive(Serialize, Debug, PartialEq)]
pub struct Source {
    pub label: String,
    pub res: Option<u32>,
    pub premium: bool,
    pub src: String,
    #[serde(rename = "providerId")]
    pub provider_id: String,
    #[serde(rename = "serverId")]
    pub server_id: String,
    #[serde(rename = "serverName")]
    pub server_name: String,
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

pub(crate) fn source_label(value: Option<&Value>, resolution: Option<u32>) -> String {
    let label = source_metadata_text(value);
    if !label.is_empty() {
        return label;
    }

    resolution
        .map(|value| format!("{}p", value))
        .unwrap_or_else(|| "Unknown quality".to_string())
}

pub(crate) fn normalize_source(item: &Value) -> Option<Source> {
    let src = s(item.get("src"));
    if src.is_empty() {
        return None;
    }

    let server_id = reqwest::Url::parse(&src)
        .ok()?
        .host_str()?
        .trim_end_matches('.')
        .to_ascii_lowercase();
    let resolution = source_resolution(item.get("res"));
    Some(Source {
        label: source_label(item.get("label"), resolution),
        res: resolution,
        premium: item.get("premium").and_then(Value::as_bool).unwrap_or(false),
        src,
        provider_id: "anime3rb".to_string(),
        server_id: server_id.clone(),
        server_name: server_id,
    })
}

pub(crate) fn extract_episode_player_url(html: &str) -> Option<String> {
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
    let assignment = regex::Regex::new(r"\bvideo_sources\s*=\s*\[").ok()?;
    let bytes = page.as_bytes();
    let mut best: Option<Vec<Source>> = None;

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
                "serverName": "video.example"
            })
        );
    }
}
