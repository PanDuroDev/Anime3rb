//! Deezer public API (no key). Only 30-second previews are playable.

use super::*;

const API: &str = "https://api.deezer.com";

/// Deezer answers some failures with HTTP 200 and an `error` object.
fn check_error(value: &Value) -> Result<(), String> {
    match value.get("error") {
        Some(error) if !error.is_null() => Err(format!(
            "Deezer error: {}",
            text(error, "message").unwrap_or_else(|| "unknown".to_owned())
        )),
        _ => Ok(()),
    }
}

pub(super) fn map_track(value: &Value) -> Option<MusicTrack> {
    let id = value.get("id").and_then(Value::as_u64).filter(|id| *id > 0)?;
    if flag(value, "readable") == Some(false) || https_field(value, "preview").is_none() {
        return None;
    }
    let title = text(value, "title")?;
    let artist = value.get("artist").and_then(|artist| text(artist, "name")).unwrap_or_default();
    let album = value.get("album");
    let artwork = album.and_then(|album| {
        ["cover_xl", "cover_big", "cover_medium"].iter().find_map(|key| https_field(album, key))
    });
    Some(MusicTrack {
        id: format!("{SOURCE_DEEZER}:{id}"),
        source: SOURCE_DEEZER.to_owned(),
        title,
        artist,
        album: album.and_then(|album| text(album, "title")),
        artwork,
        duration_seconds: positive_duration(value, "duration"),
        full_length: false,
        explicit: flag(value, "explicit_lyrics").unwrap_or(false),
        extra: None,
        anime: None,
    })
}

pub(super) fn map_tracks(value: &Value, limit: usize) -> Result<Vec<MusicTrack>, String> {
    check_error(value)?;
    let mut tracks = dedupe_tracks(array(value, "data").iter().filter_map(map_track).collect());
    tracks.truncate(limit);
    Ok(tracks)
}

pub(super) async fn chart(limit: usize) -> Result<Vec<MusicTrack>, String> {
    let url = build_url(API, "/chart/0/tracks", &[("limit", &(limit + 10).to_string())])?;
    map_tracks(&get_json(url).await?, limit)
}

pub(super) async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let url = build_url(API, "/search", &[("q", query), ("limit", &(limit + 10).to_string())])?;
    map_tracks(&get_json(url).await?, limit)
}

pub(super) fn map_stream(value: &Value) -> Result<MusicStream, String> {
    check_error(value)?;
    if flag(value, "readable") == Some(false) {
        return Err("This Deezer track is not playable".to_owned());
    }
    let url = https_field(value, "preview").ok_or_else(|| "This Deezer track has no preview".to_owned())?;
    Ok(MusicStream { url, full_length: false, mime: Some("audio/mpeg".to_owned()) })
}

/// Preview URLs are signed and expire, so each play asks for a fresh one.
pub(super) async fn stream(id: u64) -> Result<MusicStream, String> {
    let url = build_url(API, &format!("/track/{id}"), &[])?;
    map_stream(&get_json(url).await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> Value {
        json!({"data": [
            {"id": 3135556, "readable": true, "title": "Harder, Better, Faster, Stronger", "duration": 224,
             "explicit_lyrics": false, "preview": "https://cdnt-preview.dzcdn.net/api/1/x.mp3?hdnea=exp=1",
             "artist": {"name": "Daft Punk"},
             "album": {"title": "Discovery", "cover_medium": "https://cdn-images.dzcdn.net/m.jpg",
                       "cover_xl": "https://cdn-images.dzcdn.net/xl.jpg"}},
            {"id": 2, "readable": false, "title": "Blocked", "preview": "https://cdnt-preview.dzcdn.net/b.mp3"},
            {"id": 3, "title": "No preview", "preview": ""},
            {"id": 4, "title": "Insecure", "preview": "http://cdnt-preview.dzcdn.net/c.mp3"},
            {"id": "bad", "title": "Bad id", "preview": "https://cdnt-preview.dzcdn.net/d.mp3"},
            {"id": 5, "title": "Explicit", "explicit_lyrics": true, "preview": "https://cdnt-preview.dzcdn.net/e.mp3",
             "artist": {"name": "X"}, "album": {"cover_xl": "http://insecure/xl.jpg"}},
            "garbage",
            {"id": 3135556, "title": "Harder, Better, Faster, Stronger", "preview": "https://cdnt-preview.dzcdn.net/x.mp3"}
        ]})
    }

    #[test]
    fn maps_tracks_and_skips_unplayable() {
        let tracks = map_tracks(&fixture(), 10).unwrap();
        assert_eq!(tracks.len(), 2);
        let first = &tracks[0];
        assert_eq!(first.id, "deezer:3135556");
        assert_eq!(first.source, "deezer");
        assert_eq!(first.artist, "Daft Punk");
        assert_eq!(first.album.as_deref(), Some("Discovery"));
        assert_eq!(first.artwork.as_deref(), Some("https://cdn-images.dzcdn.net/xl.jpg"));
        assert_eq!(first.duration_seconds, Some(224.0));
        assert!(!first.full_length);
        assert!(tracks[1].explicit);
        assert_eq!(tracks[1].artwork, None);
    }

    #[test]
    fn honours_limit_and_error_objects() {
        assert_eq!(map_tracks(&fixture(), 1).unwrap().len(), 1);
        assert!(map_tracks(&json!({"error": {"type": "Exception", "message": "Quota"}}), 5).is_err());
        assert!(map_tracks(&json!({"unexpected": true}), 5).unwrap().is_empty());
    }

    #[test]
    fn maps_stream() {
        let stream = map_stream(&json!({"id": 1, "readable": true, "preview": "https://cdnt-preview.dzcdn.net/p.mp3"})).unwrap();
        assert_eq!(stream.url, "https://cdnt-preview.dzcdn.net/p.mp3");
        assert!(!stream.full_length);
        assert!(map_stream(&json!({"id": 1, "preview": "http://cdnt-preview.dzcdn.net/p.mp3"})).is_err());
        assert!(map_stream(&json!({"id": 1, "preview": ""})).is_err());
        assert!(map_stream(&json!({"error": {"message": "no data"}})).is_err());
    }
}
