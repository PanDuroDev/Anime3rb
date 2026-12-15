//! Audius public API. Full-length streams; gated tracks are skipped.

use super::*;

const API: &str = "https://api.audius.co/v1";
const APP_NAME: &str = "Anime3rb";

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
    fn maps_stream_url() {
        let stream = map_stream(&json!({"data": "https://creatornode.audius.co/tracks/cidstream/Qm?signature=x"})).unwrap();
        assert!(stream.url.starts_with("https://creatornode.audius.co/"));
        assert!(stream.full_length);
        assert!(map_stream(&json!({"data": "http://creatornode.audius.co/x"})).is_err());
        assert!(map_stream(&json!({"data": null})).is_err());
        assert!(map_stream(&json!({})).is_err());
    }
}
