//! Every video of a YouTube playlist, for the YouTube series provider
//! (`providers/youtube.rs`). It asks the same three sources as the music
//! side, in the same order: the list YouTube's own pages read (what
//! youtube.js calls), then yt-dlp, then the Data API when the build has a key.

use super::*;
use serde_json::json;
use std::collections::{HashMap, HashSet};

/// Pages hold 100 videos; the longest series has under 500.
const MAX_PAGES: usize = 12;
const MAX_VIDEOS: usize = 1000;
const BROWSE: &str = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false";
const WEB_VERSION: &str = "2.20251201.01.00";
const BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PlaylistVideo {
    pub id: String,
    pub title: String,
    /// Missing when the source doesn't say.
    pub seconds: Option<u32>,
}

pub(crate) fn valid_playlist_id(value: &str) -> bool {
    (10..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

pub(crate) fn valid_video_id(value: &str) -> bool {
    youtube::valid_video_id(value)
}

pub(crate) async fn playlist_videos(id: &str) -> Result<Vec<PlaylistVideo>, String> {
    if !valid_playlist_id(id) {
        return Err("Invalid playlist".to_owned());
    }
    let first = match from_pages(id).await {
        Ok(videos) if !videos.is_empty() => return Ok(videos),
        Ok(_) => "YouTube listed no videos".to_owned(),
        Err(error) => error,
    };
    if let Ok(entries) = ytdlp::videos(id, MAX_VIDEOS).await {
        let videos = from_entries(&entries);
        if !videos.is_empty() {
            return Ok(videos);
        }
    }
    match from_api(id).await {
        Ok(videos) if !videos.is_empty() => Ok(videos),
        _ => Err(first),
    }
}

async fn browse(request: Value) -> Result<Value, String> {
    let mut body = json!({
        "context": { "client": { "clientName": "WEB", "clientVersion": WEB_VERSION, "hl": "ar", "gl": "US" } }
    });
    if let (Some(body), Some(request)) = (body.as_object_mut(), request.as_object()) {
        body.extend(request.clone());
    }
    let headers = HashMap::from([
        ("content-type".to_owned(), "application/json".to_owned()),
        ("accept-language".to_owned(), "ar".to_owned()),
        ("user-agent".to_owned(), BROWSER.to_owned()),
        ("x-youtube-client-name".to_owned(), "1".to_owned()),
        (
            "x-youtube-client-version".to_owned(),
            WEB_VERSION.to_owned(),
        ),
    ]);
    let (status, answer) = youtube::page_request(BROWSE, &headers, body.to_string()).await?;
    if status != 200 {
        return Err(format!("www.youtube.com answered HTTP {status}"));
    }
    serde_json::from_str(&answer).map_err(|_| "www.youtube.com returned malformed JSON".to_owned())
}

async fn from_pages(id: &str) -> Result<Vec<PlaylistVideo>, String> {
    let mut videos = Vec::new();
    let mut seen = HashSet::new();
    let mut request = json!({ "browseId": format!("VL{id}") });
    for _ in 0..MAX_PAGES {
        let (found, next) = read_page(&browse(request).await?);
        let before = videos.len();
        videos.extend(
            found
                .into_iter()
                .filter(|video| seen.insert(video.id.clone())),
        );
        let Some(next) = next.filter(|_| videos.len() > before) else {
            break;
        };
        request = json!({ "continuation": next });
    }
    Ok(videos)
}

/// The videos on one answer of YouTube's, and the token of the next page.
fn read_page(page: &Value) -> (Vec<PlaylistVideo>, Option<String>) {
    let mut videos = Vec::new();
    visit(page, &mut |key, value| match key {
        "lockupViewModel" => videos.extend(lockup(value)),
        // The form the list had before, still sent to some visitors.
        "playlistVideoRenderer" => videos.extend(renderer(value)),
        _ => {}
    });
    let mut token = None;
    visit(page, &mut |key, value| {
        if token.is_none()
            && matches!(
                key,
                "continuationItemViewModel" | "continuationItemRenderer"
            )
        {
            visit(value, &mut |key, value| {
                if token.is_none() && key == "continuationCommand" {
                    token = text(value, "token");
                }
            });
        }
    });
    (videos, token)
}

fn visit<'a>(value: &'a Value, see: &mut dyn FnMut(&str, &'a Value)) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                see(key, value);
                visit(value, &mut *see);
            }
        }
        Value::Array(items) => {
            for item in items {
                visit(item, &mut *see);
            }
        }
        _ => {}
    }
}

fn video(id: String, title: String, seconds: Option<u32>) -> Option<PlaylistVideo> {
    (valid_video_id(&id) && !title.is_empty()).then_some(PlaylistVideo { id, title, seconds })
}

fn lockup(value: &Value) -> Option<PlaylistVideo> {
    let title = value.pointer("/metadata/lockupMetadataViewModel/title")?;
    let mut seconds = None;
    if let Some(image) = value.get("contentImage") {
        visit(image, &mut |key, badge| {
            if key == "thumbnailBadgeViewModel" && seconds.is_none() {
                seconds = text(badge, "text").and_then(|text| clock(&text));
            }
        });
    }
    video(text(value, "contentId")?, text(title, "content")?, seconds)
}

fn renderer(value: &Value) -> Option<PlaylistVideo> {
    let title = value.pointer("/title/runs/0")?;
    let seconds = text(value, "lengthSeconds").and_then(|seconds| seconds.parse().ok());
    video(text(value, "videoId")?, text(title, "text")?, seconds)
}

/// "1:02:03" in seconds.
fn clock(value: &str) -> Option<u32> {
    let parts: Vec<u32> = value
        .split(':')
        .map(|part| part.trim().parse().ok())
        .collect::<Option<_>>()?;
    (2..=3).contains(&parts.len()).then(|| {
        parts.iter().fold(0u32, |total, part| {
            total.saturating_mul(60).saturating_add(*part)
        })
    })
}

fn from_entries(entries: &[Value]) -> Vec<PlaylistVideo> {
    entries
        .iter()
        .filter_map(|entry| {
            let seconds = entry
                .get("duration")
                .and_then(Value::as_f64)
                .map(|seconds| seconds as u32);
            video(text(entry, "id")?, text(entry, "title")?, seconds)
        })
        .collect()
}

async fn from_api(id: &str) -> Result<Vec<PlaylistVideo>, String> {
    let mut videos = Vec::new();
    let mut page = String::new();
    for _ in 0..MAX_VIDEOS / 50 {
        let mut params = vec![
            ("part", "snippet"),
            ("maxResults", "50"),
            ("playlistId", id),
        ];
        if !page.is_empty() {
            params.push(("pageToken", page.as_str()));
        }
        let answer = youtube::get("/playlistItems", &params).await?;
        videos.extend(array(&answer, "items").iter().filter_map(|item| {
            let snippet = item.get("snippet")?;
            video(
                text(snippet.get("resourceId")?, "videoId")?,
                text(snippet, "title")?,
                None,
            )
        }));
        match text(&answer, "nextPageToken") {
            Some(next) => page = next,
            None => break,
        }
    }
    Ok(videos)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = include_str!("../../tests/fixtures/youtube/playlist.json");

    #[test]
    fn reads_a_page_and_the_token_of_the_next() {
        let (videos, next) = read_page(&serde_json::from_str(PAGE).unwrap());
        assert_eq!(videos.len(), 3);
        assert_eq!(videos[0].id, "cZeO_M8GL9A");
        assert_eq!(videos[0].title, "مسلسل زهرة الثالوث - الحلقة 1 | مدبلج");
        assert!(
            videos
                .iter()
                .all(|video| video.seconds.is_some_and(|seconds| seconds > 1200)),
            "{videos:?}"
        );
        assert!(next.is_some_and(|token| token.starts_with("4qmFsg")));
    }

    #[test]
    fn reads_the_older_list_and_the_last_page() {
        let page = json!({ "contents": [
            { "playlistVideoRenderer": { "videoId": "cZeO_M8GL9A", "title": { "runs": [{ "text": "Episode 1" }] }, "lengthSeconds": "2640" } },
            { "playlistVideoRenderer": { "videoId": "../../evil", "title": { "runs": [{ "text": "Bad id" }] } } }
        ] });
        let (videos, next) = read_page(&page);
        assert_eq!(
            videos,
            [PlaylistVideo {
                id: "cZeO_M8GL9A".into(),
                title: "Episode 1".into(),
                seconds: Some(2640)
            }]
        );
        assert_eq!(next, None);
    }

    #[test]
    fn reads_times_and_ytdlp_entries() {
        assert_eq!(clock("44:23"), Some(2663));
        assert_eq!(clock("1:02:03"), Some(3723));
        assert_eq!(clock("LIVE"), None);
        let entries = [
            json!({ "id": "cZeO_M8GL9A", "title": "One", "duration": 2663.0 }),
            json!({ "id": "x", "title": "Two" }),
        ];
        assert_eq!(from_entries(&entries).len(), 1);
    }

    #[test]
    fn takes_only_playlist_ids() {
        assert!(valid_playlist_id("PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49"));
        assert!(valid_playlist_id("PLWG95YSRBYzs"));
        assert!(!valid_playlist_id("PL&list=x"));
        assert!(!valid_playlist_id("short"));
    }
}
