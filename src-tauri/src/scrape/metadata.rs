use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    anime3rb_title_slug, artwork_cache_get, artwork_cache_put, kitsu_match_score, network,
    normalize_kitsu_title, KITSU_API,
};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeMetadata {
    pub year: Option<u16>,
    pub season: Option<String>,
    pub studio: Option<String>,
    pub status: Option<String>,
    /// Kitsu averageRating, on Kitsu's 0-100 scale.
    pub score: Option<f32>,
    pub provider: String,
    pub provider_id: String,
}

fn non_empty(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn season_for_month(month: u32) -> Option<&'static str> {
    match month {
        1..=3 => Some("winter"),
        4..=6 => Some("spring"),
        7..=9 => Some("summer"),
        10..=12 => Some("fall"),
        _ => None,
    }
}

fn parse_start_date(value: Option<&Value>) -> (Option<u16>, Option<String>) {
    let Some(date) = non_empty(value) else {
        return (None, None);
    };
    let mut parts = date.split('-');
    let year = parts.next().and_then(|part| part.parse::<u16>().ok());
    let month = parts.next().and_then(|part| part.parse::<u32>().ok());

    match (year, month.and_then(season_for_month)) {
        (Some(year), Some(season)) => (Some(year), Some(season.to_owned())),
        (Some(year), None) => (Some(year), None),
        _ => (None, None),
    }
}

fn parse_score(value: Option<&Value>) -> Option<f32> {
    let score = value.and_then(|value| {
        value
            .as_f64()
            .or_else(|| value.as_str().and_then(|text| text.trim().parse::<f64>().ok()))
    })? as f32;

    (score.is_finite() && (0.0..=100.0).contains(&score)).then_some(score)
}

fn parse_record(record: &Value) -> Option<AnimeMetadata> {
    let provider_id = non_empty(record.get("id"))?;
    let attributes = record.get("attributes")?;
    let (year, season) = parse_start_date(attributes.get("startDate"));

    Some(AnimeMetadata {
        year,
        season,
        // Kitsu's generic producer relationship does not prove that a company is
        // the animation studio, so leave this field absent rather than guessing.
        studio: None,
        status: non_empty(attributes.get("status")),
        score: parse_score(attributes.get("averageRating")),
        provider: "kitsu".to_owned(),
        provider_id,
    })
}

/// Returns a match only when the highest-scoring candidate identifies one Kitsu
/// record. Equal-scoring records with different IDs are treated as ambiguous.
fn select_unique_best_match<'a>(
    records: &'a [Value],
    wanted_name: &str,
    wanted_slug: &str,
) -> Option<&'a Value> {
    let mut best_score = 0;
    let mut best_id: Option<&str> = None;
    let mut best_record = None;
    let mut ambiguous = false;

    for record in records {
        let Some(id) = record.get("id").and_then(Value::as_str).filter(|id| !id.is_empty())
        else {
            continue;
        };
        let score = kitsu_match_score(record, wanted_name, wanted_slug);
        if score == 0 {
            continue;
        }

        if score > best_score {
            best_score = score;
            best_id = Some(id);
            best_record = Some(record);
            ambiguous = false;
        } else if score == best_score && best_id != Some(id) {
            ambiguous = true;
        }
    }

    if ambiguous {
        None
    } else {
        best_record
    }
}

#[tauri::command]
pub async fn anime_metadata(anime_url: String, anime_name: String) -> Option<AnimeMetadata> {
    let slug = anime3rb_title_slug(&anime_url).ok()?;
    let fallback_name = slug.replace('-', " ");
    let query_name = if anime_name.trim().is_empty() {
        fallback_name.as_str()
    } else {
        anime_name.trim()
    };
    let wanted_name = normalize_kitsu_title(query_name);
    let wanted_slug = normalize_kitsu_title(&slug);
    if wanted_name.is_empty() && wanted_slug.is_empty() {
        return None;
    }

    let cache_key = format!("anime-metadata:kitsu:{slug}:{wanted_name}");
    if let Some(cached) = artwork_cache_get(&cache_key) {
        if cached == "!" {
            return None;
        }
        if let Ok(metadata) = serde_json::from_str::<AnimeMetadata>(&cached) {
            return Some(metadata);
        }
    }

    let search = urlencoding::encode(query_name);
    let endpoint = format!(
        "{KITSU_API}/anime?filter%5Btext%5D={search}&page%5Blimit%5D=10"
    );
    // Metadata is optional enrichment. A provider outage must not become an
    // error path for the anime page or the playback flow.
    let payload = network::kitsu_json(&endpoint).await.ok()?;
    let records = payload.get("data").and_then(Value::as_array)?;

    let Some(record) = select_unique_best_match(records, &wanted_name, &wanted_slug) else {
        if !records.is_empty() {
            // Do not cache ambiguous results: a later provider response may be
            // corrected, and ambiguity is not equivalent to a verified no-match.
            return None;
        }
        artwork_cache_put(cache_key, "!".to_owned());
        return None;
    };

    let metadata = parse_record(record)?;
    if let Ok(serialized) = serde_json::to_string(&metadata) {
        artwork_cache_put(cache_key, serialized);
    }
    Some(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn derives_year_and_season_from_start_date() {
        assert_eq!(
            parse_start_date(Some(&json!("2024-01-10"))),
            (Some(2024), Some("winter".into()))
        );
        assert_eq!(
            parse_start_date(Some(&json!("2024-05-10"))),
            (Some(2024), Some("spring".into()))
        );
        assert_eq!(
            parse_start_date(Some(&json!("2024-08-10"))),
            (Some(2024), Some("summer".into()))
        );
        assert_eq!(
            parse_start_date(Some(&json!("2024-11-10"))),
            (Some(2024), Some("fall".into()))
        );
        assert_eq!(parse_start_date(Some(&json!("unknown"))), (None, None));
        assert_eq!(parse_start_date(None), (None, None));
    }

    #[test]
    fn rejects_out_of_range_scores_and_accepts_numeric_strings() {
        assert_eq!(parse_score(Some(&json!(82.5))), Some(82.5));
        assert_eq!(parse_score(Some(&json!("84.2"))), Some(84.2));
        assert_eq!(parse_score(Some(&json!(101))), None);
        assert_eq!(parse_score(Some(&json!(-1))), None);
        assert_eq!(parse_score(Some(&json!("not-a-score"))), None);
        assert_eq!(parse_score(Some(&json!(1.0e308))), None);
    }

    #[test]
    fn normalizes_optional_fields_without_fabricating_studio() {
        let record = json!({
            "id": "123",
            "attributes": {
                "startDate": "2023-10-01",
                "status": "finished",
                "averageRating": "84.2"
            }
        });
        let metadata = parse_record(&record).unwrap();

        assert_eq!(metadata.year, Some(2023));
        assert_eq!(metadata.season.as_deref(), Some("fall"));
        assert_eq!(metadata.status.as_deref(), Some("finished"));
        assert_eq!(metadata.score, Some(84.2));
        assert_eq!(metadata.studio, None);
        assert_eq!(metadata.provider, "kitsu");
        assert_eq!(metadata.provider_id, "123");
    }

    #[test]
    fn missing_or_malformed_fields_remain_absent() {
        let metadata = parse_record(&json!({"id":"456","attributes":{}})).unwrap();

        assert_eq!(metadata.year, None);
        assert_eq!(metadata.season, None);
        assert_eq!(metadata.status, None);
        assert_eq!(metadata.score, None);
        assert_eq!(metadata.studio, None);
        assert!(parse_record(&json!({"attributes":{}})).is_none());
    }

    #[test]
    fn title_matching_rejects_related_titles_and_ambiguous_best_matches() {
        let series = json!({
            "id": "1",
            "attributes": {"slug":"one-piece","canonicalTitle":"One Piece"}
        });
        let film = json!({
            "id": "2",
            "attributes": {"slug":"one-piece-film-z","canonicalTitle":"One Piece Film Z"}
        });
        assert_eq!(
            select_unique_best_match(&[series.clone(), film], "onepiece", "onepiece")
                .and_then(|record| record.get("id"))
                .and_then(Value::as_str),
            Some("1")
        );

        let duplicate = json!({
            "id": "3",
            "attributes": {"slug":"one-piece","canonicalTitle":"One Piece"}
        });
        assert!(select_unique_best_match(
            &[series.clone(), duplicate],
            "onepiece",
            "onepiece"
        )
        .is_none());
        assert!(select_unique_best_match(&[], "onepiece", "onepiece").is_none());
    }

    #[test]
    fn same_provider_record_repeated_is_not_a_false_ambiguity() {
        let first = json!({
            "id": "1",
            "attributes": {"slug":"one-piece","canonicalTitle":"One Piece"}
        });
        let second = first.clone();

        assert!(select_unique_best_match(
            &[first, second],
            "onepiece",
            "onepiece"
        )
        .is_some());
    }
}
