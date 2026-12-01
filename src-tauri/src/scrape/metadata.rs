use serde::Serialize;
use serde_json::Value;

use super::{
    anime3rb_title_slug, artwork_cache_get, artwork_cache_put, kitsu_match_score,
    network, normalize_kitsu_title, KITSU_API,
};

#[derive(Serialize, Clone, Debug, PartialEq)]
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
    value.and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty()).map(str::to_owned)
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
    let Some(date) = non_empty(value) else { return (None, None) };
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
    let score = value.and_then(|value| value.as_f64()
        .or_else(|| value.as_str().and_then(|text| text.parse::<f64>().ok())))? as f32;
    (score.is_finite() && (0.0..=100.0).contains(&score)).then_some(score)
}

fn select_unique_best_match<'a>(records: &'a [Value], wanted_name: &str, wanted_slug: &str) -> Option<&'a Value> {
    let Some(record) = select_unique_best_match(records, &wanted_name, &wanted_slug) else {
        artwork_cache_put(cache_key, "!".to_owned());
        return Ok(None);
    };

    let Some(metadata) = parse_record(record) else {
        return Ok(None);
    };
    if let Ok(serialized) = serde_json::to_string(&metadata) {
        artwork_cache_put(cache_key, serialized);
    }
    Ok(Some(metadata))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn derives_year_and_season_only_from_a_valid_start_date() {
        assert_eq!(parse_start_date(Some(&json!("2024-01-10"))), (Some(2024), Some("winter".into())));
        assert_eq!(parse_start_date(Some(&json!("2024-05-10"))), (Some(2024), Some("spring".into())));
        assert_eq!(parse_start_date(Some(&json!("2024-08-10"))), (Some(2024), Some("summer".into())));
        assert_eq!(parse_start_date(Some(&json!("2024-11-10"))), (Some(2024), Some("fall".into())));
        assert_eq!(parse_start_date(Some(&json!("unknown"))), (None, None));
        assert_eq!(parse_start_date(None), (None, None));
    }

    #[test]
    fn rejects_out_of_range_scores_and_accepts_kitsu_numeric_strings() {
        assert_eq!(parse_score(Some(&json!(82.5))), Some(82.5));
        assert_eq!(parse_score(Some(&json!("84.2"))), Some(84.2));
        assert_eq!(parse_score(Some(&json!(101))), None);
        assert_eq!(parse_score(Some(&json!(-1))), None);
        assert_eq!(parse_score(Some(&json!("not-a-score"))), None);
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
        let series = json!({"attributes":{"slug":"one-piece","canonicalTitle":"One Piece"}});
        let film = json!({"attributes":{"slug":"one-piece-film-z","canonicalTitle":"One Piece Film Z"}});
        assert!(select_unique_best_match(&[series.clone(), film], "onepiece", "onepiece").is_some());

        let duplicate = json!({"attributes":{"slug":"one-piece","canonicalTitle":"One Piece"}});
        assert!(select_unique_best_match(&[series.clone(), duplicate], "onepiece", "onepiece").is_none());
        assert!(select_unique_best_match(&[], "onepiece", "onepiece").is_none());
    }
}
