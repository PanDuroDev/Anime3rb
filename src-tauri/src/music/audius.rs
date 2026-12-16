//! Audius public API. Full-length streams; gated tracks are skipped.

use super::*;

const API: &str = "https://api.audius.co/v1";
const APP_NAME: &str = "Kurogane";

/// Free, public and streamable: no stream gate, conditions or denied access.
fn openly_streamable(value: &Value) -> bool {
    let denied = |key: &str, unwanted: bool| flag(value, key) == Some(unwanted);
    let conditions = value.get("stream_conditions").is_some_and(|conditions| match conditions {
        Value::Null => false,
        Value::Object(map) => !map.is_empty(),
        _ => true,
    });
    let access_denied = value
        .get("access")
        .is_some_and(|access| flag(access, "stream") == Some(false));
    !(denied("is_streamable", false)
        || denied("is_stream_gated", true)
        || denied("is_delete", true)
        || denied("is_available", false)
        || denied("is_unlisted", true)
        || denied("is_scheduled_release", true)
        || conditions
        || access_denied)
}

/// The artist lets anyone keep the track, with no purchase or follow asked.
fn openly_downloadable(value: &Value) -> bool {
    openly_streamable(value)
        && flag(value, "is_downloadable") == Some(true)
        && flag(value, "is_download_gated") != Some(true)
        && value.get("download_conditions").is_none_or(Value::is_null)
        && value.get("access").is_none_or(|access| flag(access, "download") != Some(false))
}

pub(super) fn map_track(value: &Value) -> Option<MusicTrack> {
    let id = text(value, "id").filter(|id| valid_audius_id(id))?;
    if !openly_streamable(value) {
        return None;
    }
    let title = text(value, "title")?;
    let artist = value
        .get("user")
        .and_then(|user| text(user, "name").or_else(|| text(user, "handle")))
        .unwrap_or_default();
    let artwork = value.get("artwork").and_then(|artwork| {
        ["1000x1000", "480x480", "150x150"].iter().find_map(|key| https_field(artwork, key))
    });
    let explicit = text(value, "parental_warning_type").is_some_and(|warning| warning.to_ascii_lowercase().contains("explicit"));
    Some(MusicTrack {
        id: format!("{SOURCE_AUDIUS}:{id}"),
        source: SOURCE_AUDIUS.to_owned(),
        title,
        artist,
        album: None,
        artwork,
        duration_seconds: positive_duration(value, "duration"),
        full_length: true,
        explicit,
        extra: text(value, "genre"),
        anime: None,
        downloadable: openly_downloadable(value),
    })
}

pub(super) fn map_tracks(value: &Value, limit: usize) -> Vec<MusicTrack> {
    let mut tracks = dedupe_tracks(array(value, "data").iter().filter_map(map_track).collect());
    tracks.truncate(limit);
    tracks
}

pub(super) async fn trending(limit: usize) -> Result<Vec<MusicTrack>, String> {
    let url = build_url(API, "/tracks/trending", &[("app_name", APP_NAME), ("limit", &(limit + 10).to_string())])?;
    Ok(map_tracks(&get_json(url).await?, limit))
}

pub(super) async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let url = build_url(
        API,
        "/tracks/search",
        &[("query", query), ("app_name", APP_NAME), ("limit", &(limit + 10).to_string())],
    )?;
    Ok(map_tracks(&get_json(url).await?, limit))
}

pub(super) fn map_stream(value: &Value) -> Result<MusicStream, String> {
    let url = https_field(value, "data").ok_or_else(|| "Audius did not return a secure stream URL".to_owned())?;
    Ok(MusicStream { url, full_length: true, mime: None })
}

/// `no_redirect=true` answers `{"data": "<content node URL>"}` instead of a 302.
pub(super) async fn stream(id: &str) -> Result<MusicStream, String> {
    if !valid_audius_id(id) {
        return Err("Invalid track id".to_owned());
    }
    let url = build_url(API, &format!("/tracks/{id}/stream"), &[("app_name", APP_NAME), ("no_redirect", "true")])?;
    let value = get_json_or_404(url).await?.ok_or_else(|| "This Audius track is no longer available".to_owned())?;
    map_stream(&value)
}

/// The same file on each server that has it: the track's own link, then its
/// mirrors. Single servers are often down.
fn download_links(track: &Value) -> Vec<String> {
    let Some(download) = track.get("download") else { return Vec::new() };
    let Some(link) = https_field(download, "url").and_then(|link| Url::parse(&link).ok()) else { return Vec::new() };
    let mut links = vec![link.to_string()];
    for mirror in array(download, "mirrors").iter().filter_map(Value::as_str).filter_map(https_url).take(3) {
        let mut copy = link.clone();
        let host = Url::parse(&mirror).ok().and_then(|mirror| mirror.host_str().map(str::to_owned));
        if host.is_some_and(|host| copy.set_host(Some(&host)).is_ok()) && !links.contains(&copy.to_string()) {
            links.push(copy.to_string());
        }
    }
    links
}

/// Where to get the file, best first, once the track itself says it may be
/// downloaded.
pub(super) async fn download(id: &str) -> Result<Vec<MusicStream>, String> {
    if !valid_audius_id(id) {
        return Err("Invalid track id".to_owned());
    }
    let track = build_url(API, &format!("/tracks/{id}"), &[("app_name", APP_NAME)])?;
    let answer = get_json_or_404(track).await?.ok_or_else(|| "This Audius track is no longer available".to_owned())?;
    let track = answer
        .get("data")
        .filter(|track| openly_downloadable(track))
        .ok_or_else(|| "The artist doesn't offer this song as a download".to_owned())?;
    // The artist's own file, an MP3 or a WAV. The endpoint picks a server itself, so it goes last.
    let mut links = download_links(track);
    links.push(build_url(API, &format!("/tracks/{id}/download"), &[("app_name", APP_NAME)])?.into());
    Ok(links.into_iter().map(|url| MusicStream { url, full_length: true, mime: Some("audio/mpeg".to_owned()) }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_streamable_tracks_only() {
        let value = json!({"data": [
            {"id": "P9V6X", "title": "Naruto Sasuke", "duration": 143, "genre": "Hip-Hop/Rap",
             "is_streamable": true, "is_stream_gated": false, "stream_conditions": null,
             "access": {"stream": true}, "user": {"name": "Escobeats", "handle": "escobeats"},
             "artwork": {"150x150": "https://node.example/150.jpg", "1000x1000": "https://node.example/1000.jpg"}},
            {"id": "Gated1", "title": "Gated", "is_stream_gated": true},
            {"id": "Cond1", "title": "Conditions", "stream_conditions": {"usdc_purchase": {"price": 100}}},
            {"id": "NoAccess", "title": "No access", "access": {"stream": false}},
            {"id": "NotStream", "title": "Not streamable", "is_streamable": false},
            {"id": "Deleted", "title": "Deleted", "is_delete": true},
            {"id": "bad/id", "title": "Bad id"},
            {"id": "Handle1", "title": "Handle only", "user": {"handle": "dj"}, "artwork": {"480x480": "http://insecure/480.jpg"}},
            42
        ]});
        let tracks = map_tracks(&value, 10);
        let ids: Vec<_> = tracks.iter().map(|track| track.id.as_str()).collect();
        assert_eq!(ids, ["audius:P9V6X", "audius:Handle1"]);
        let first = &tracks[0];
        assert_eq!(first.artist, "Escobeats");
        assert_eq!(first.artwork.as_deref(), Some("https://node.example/1000.jpg"));
        assert_eq!(first.duration_seconds, Some(143.0));
        assert_eq!(first.extra.as_deref(), Some("Hip-Hop/Rap"));
        assert!(first.full_length);
        assert_eq!(tracks[1].artist, "dj");
        assert_eq!(tracks[1].artwork, None);
        assert!(map_tracks(&json!({"data": "nope"}), 10).is_empty());
    }

    #[test]
    fn downloads_only_what_the_artist_offers() {
        let open = json!({"id": "Open1", "title": "Open", "is_downloadable": true, "is_download_gated": false,
            "download_conditions": null, "access": {"stream": true, "download": true}});
        assert!(openly_downloadable(&open));
        assert!(map_track(&open).unwrap().downloadable);
        let with = |key: &str, value: Value| {
            let mut track = open.clone();
            track[key] = value;
            track
        };
        assert!(!openly_downloadable(&with("is_downloadable", json!(false))));
        assert!(!openly_downloadable(&with("is_downloadable", Value::Null)));
        assert!(!openly_downloadable(&with("is_download_gated", json!(true))));
        assert!(!openly_downloadable(&with("download_conditions", json!({"follow_user_id": 1}))));
        assert!(!openly_downloadable(&with("access", json!({"stream": true, "download": false}))));
    }

    #[test]
    fn lists_the_mirrors_of_a_download() {
        let links = download_links(&json!({"download": {
            "url": "https://a.example/tracks/cidstream/Qm?signature=x",
            "mirrors": ["https://b.example", "http://insecure.example", "https://a.example", 5]
        }}));
        assert_eq!(links, ["https://a.example/tracks/cidstream/Qm?signature=x", "https://b.example/tracks/cidstream/Qm?signature=x"]);
        assert!(download_links(&json!({"download": null})).is_empty());
    }

    #[test]
    fn maps_stream_url() {
        let stream = map_stream(&json!({"data": "https://creatornode.audius.co/tracks/cidstream/Qm?signature=x"})).unwrap();
        assert!(stream.url.starts_with("https://creatornode.audius.co/"));
        assert!(stream.full_length);
        assert!(map_stream(&json!({"data": "http://creatornode.audius.co/x"})).is_err());
        assert!(map_stream(&json!({"data": null})).is_err());
        assert!(map_stream(&json!({})).is_err());
    }
}
