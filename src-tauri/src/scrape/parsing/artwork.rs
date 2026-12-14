use serde_json::Value;
use std::collections::HashMap;

use super::super::s;
use super::urls::{valid_episode_artwork_url, valid_kitsu_image_url};

pub(crate) fn normalize_kitsu_title(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The Kitsu id of the single best match. When two different records tie on
/// the best score (two series with the same title, e.g. a 1999 show and its
/// 2011 remake), there is no safe choice, so none is made: the old code took
/// whichever came last and showed the other series' artwork.
pub(crate) fn unique_best_kitsu_id(records: &[Value], wanted_name: &str, wanted_slug: &str) -> Option<String> {
    let scored: Vec<(u8, String)> = records
        .iter()
        .map(|record| (kitsu_match_score(record, wanted_name, wanted_slug), s(record.get("id"))))
        .filter(|(score, id)| *score > 0 && !id.is_empty())
        .collect();
    let best = scored.iter().map(|(score, _)| *score).max()?;
    let mut ids = scored.iter().filter(|(score, _)| *score == best).map(|(_, id)| id);
    let first = ids.next()?.clone();
    if ids.any(|id| *id != first) {
        return None;
    }
    Some(first)
}

pub(crate) fn kitsu_match_score(item: &Value, wanted_name: &str, wanted_slug: &str) -> u8 {
    let attributes = match item.get("attributes") {
        Some(attributes) => attributes,
        None => return 0,
    };
    let slug = s(attributes.get("slug"));
    if !wanted_slug.is_empty() && normalize_kitsu_title(&slug) == wanted_slug {
        return 3;
    }

    let canonical = s(attributes.get("canonicalTitle"));
    if !wanted_name.is_empty() && normalize_kitsu_title(&canonical) == wanted_name {
        return 2;
    }

    attributes
        .get("titles")
        .and_then(Value::as_object)
        .map(|titles| {
            titles
                .values()
                .filter_map(Value::as_str)
                .any(|title| normalize_kitsu_title(title) == wanted_name)
        })
        .unwrap_or(false)
        .then_some(2)
        .unwrap_or(0)
}

pub(crate) fn parse_kitsu_episode_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    if let Some(records) = payload.get("data").and_then(Value::as_array) {
        for record in records {
            let Some(attributes) = record.get("attributes") else {
                continue;
            };
            let number = attributes
                .get("number")
                .and_then(Value::as_u64)
                .or_else(|| attributes.get("relativeNumber").and_then(Value::as_u64))
                .and_then(|number| u32::try_from(number).ok());
            let image = attributes
                .pointer("/thumbnail/original")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if let Some(number) = number {
                if !image.is_empty() && valid_kitsu_image_url(image) {
                    images.insert(number, image.to_string());
                }
            }
        }
    }
    images
}

pub(crate) fn parse_anizip_episode_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    let Some(episodes) = payload.get("episodes").and_then(Value::as_object) else {
        return images;
    };

    for (key, episode) in episodes {
        let number = episode
            .get("absoluteEpisodeNumber")
            .and_then(Value::as_u64)
            .or_else(|| key.parse::<u64>().ok())
            .or_else(|| episode.get("episodeNumber").and_then(Value::as_u64))
            .and_then(|number| u32::try_from(number).ok());
        let image = s(episode.get("image"));
        if let Some(number) = number {
            if number > 0 && !image.is_empty() && valid_episode_artwork_url(&image) {
                images.insert(number, image);
            }
        }
    }
    images
}

pub(crate) fn normalize_artwork_title(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

pub(crate) fn nogitsu_match_score(item: &Value, wanted_name: &str, wanted_slug: &str) -> u8 {
    let slug = s(item.get("slug"));
    if !wanted_slug.is_empty() && normalize_artwork_title(&slug) == wanted_slug {
        return 3;
    }

    ["title", "romanizedTitle", "nativeTitle"]
        .iter()
        .map(|field| s(item.get(*field)))
        .any(|title| !wanted_name.is_empty() && normalize_artwork_title(&title) == wanted_name)
        .then_some(2)
        .unwrap_or(0)
}

pub(crate) fn parse_nogitsu_unit_images(payload: &Value) -> HashMap<u32, String> {
    let mut images = HashMap::new();
    if let Some(items) = payload.get("items").and_then(Value::as_array) {
        for item in items {
            let number = item
                .get("number")
                .and_then(Value::as_u64)
                .and_then(|number| u32::try_from(number).ok());
            let image = s(item.pointer("/image/url"));
            let trusted = reqwest::Url::parse(&image)
                .map(|url| {
                    url.scheme() == "https" && url.host_str() == Some("cdn.nogitsu.com")
                })
                .unwrap_or(false);
            if let Some(number) = number {
                if number > 0 && !image.is_empty() && trusted {
                    images.insert(number, image);
                }
            }
        }
    }
    images
}

#[cfg(test)]
mod unique_kitsu_tests {
    use super::unique_best_kitsu_id;
    use serde_json::json;

    fn record(id: &str, slug: &str, title: &str) -> serde_json::Value {
        json!({ "id": id, "attributes": { "slug": slug, "canonicalTitle": title } })
    }

    #[test]
    fn a_tie_between_different_series_picks_none() {
        let records = [record("1", "hxh-1999", "Hunter x Hunter"), record("2", "hxh-2011", "Hunter x Hunter")];
        assert_eq!(unique_best_kitsu_id(&records, "hunterxhunter", "nomatch"), None);
    }

    #[test]
    fn a_slug_match_beats_title_ties() {
        let records = [record("1", "hunter-x-hunter", "Hunter x Hunter"), record("2", "hxh-2011", "Hunter x Hunter")];
        assert_eq!(unique_best_kitsu_id(&records, "hunterxhunter", "hunterxhunter"), Some("1".into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_kitsu_episode_images_and_ignores_malformed_or_untrusted_entries() {
        let payload = json!({
            "data": [
                {"attributes": {"number": 1, "thumbnail": {"original": "https://media.kitsu.app/episodes/1.jpg"}}},
                {"attributes": {"number": 2, "thumbnail": {"original": "http://media.kitsu.app/episodes/2.jpg"}}},
                {"attributes": {"number": "3", "thumbnail": {"original": "https://media.kitsu.app/episodes/3.jpg"}}},
                {"attributes": {"relativeNumber": 4, "thumbnail": {"original": "https://media.kitsu.io/episodes/4.jpg"}}},
                {"attributes": {"number": 5, "thumbnail": {}}}
            ]
        });
        let images = parse_kitsu_episode_images(&payload);
        assert_eq!(images.len(), 2);
        assert_eq!(images.get(&1).map(String::as_str), Some("https://media.kitsu.app/episodes/1.jpg"));
        assert_eq!(images.get(&4).map(String::as_str), Some("https://media.kitsu.io/episodes/4.jpg"));
    }

    #[test]
    fn parses_anizip_images_only_from_supported_artwork_hosts() {
        let payload = json!({
            "episodes": {
                "1": {"absoluteEpisodeNumber": 1, "image": "https://image.tmdb.org/posters/1.jpg"},
                "2": {"absoluteEpisodeNumber": 2, "image": "http://image.tmdb.org/posters/2.jpg"},
                "3": {"absoluteEpisodeNumber": 3, "image": "https://untrusted.example/3.jpg"},
                "bad": {"image": "https://cdn.anidb.net/4.jpg"}
            }
        });
        let images = parse_anizip_episode_images(&payload);
        assert_eq!(images.len(), 1);
        assert_eq!(images.get(&1).map(String::as_str), Some("https://image.tmdb.org/posters/1.jpg"));
    }

    #[test]
    fn parses_nogitsu_images_and_ignores_missing_or_unsupported_fields() {
        let payload = json!({
            "items": [
                {"number": 1, "image": {"url": "https://cdn.nogitsu.com/1.jpg"}},
                {"number": 2, "image": {"url": "https://untrusted.example/2.jpg"}},
                {"number": 3, "image": {"url": "http://cdn.nogitsu.com/3.jpg"}},
                {"image": {"url": "https://cdn.nogitsu.com/missing-number.jpg"}},
                {"number": 5, "image": "not-an-object"}
            ]
        });
        let images = parse_nogitsu_unit_images(&payload);
        assert_eq!(images.len(), 1);
        assert_eq!(images.get(&1).map(String::as_str), Some("https://cdn.nogitsu.com/1.jpg"));
    }

    #[test]
    fn title_normalization_is_case_and_punctuation_insensitive() {
        assert_eq!(normalize_kitsu_title("  Made in Abyss! "), "madeinabyss");
        assert_eq!(normalize_artwork_title("Made-in_Abyss"), "madeinabyss");
    }
}
