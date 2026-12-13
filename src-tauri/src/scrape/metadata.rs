use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

use super::{
    anime3rb_title_slug, artwork_cache_get, artwork_cache_put, kitsu_match_score, network,
    normalize_kitsu_title, KITSU_API,
};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaturityRating {
    pub value: String,
    /// Absent when the source does not identify a rating region.
    pub region: Option<String>,
    /// Provider that supplied this rating, not the catalogue provider.
    pub source: String,
    pub source_id: String,
}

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
    #[serde(default)]
    pub age_rating: Option<String>,
    #[serde(default)]
    pub maturity_rating: Option<MaturityRating>,
    /// None preserves the distinction between a missing flag and false.
    #[serde(default)]
    pub nsfw: Option<bool>,
    /// Kitsu's English synopsis, shown instead of the provider's Arabic text.
    #[serde(default)]
    pub synopsis: Option<String>,
    /// Kitsu poster, used when the provider's own cover cannot be loaded.
    #[serde(default)]
    pub poster: Option<String>,
    /// Kitsu wide cover art, used as the home spotlight backdrop.
    #[serde(default)]
    pub banner: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledEpisode {
    pub id: String,
    pub number: Option<u32>,
    pub title: Option<String>,
    pub air_date: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AnimeSchedule {
    pub matched: bool,
    pub provider_url: Option<String>,
    pub episodes: Vec<ScheduledEpisode>,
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
    let age_rating = non_empty(attributes.get("ageRating"));
    let maturity_rating = age_rating.as_ref().map(|value| MaturityRating {
        value: value.clone(),
        // Kitsu does not return a region for this field. Never infer one.
        region: None,
        source: "kitsu".to_owned(),
        source_id: provider_id.clone(),
    });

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
        age_rating,
        maturity_rating,
        nsfw: attributes.get("nsfw").and_then(Value::as_bool),
        synopsis: parse_synopsis(attributes.get("synopsis")),
        poster: kitsu_image(attributes.get("posterImage"), &["large", "medium", "original", "small"]),
        banner: kitsu_image(attributes.get("coverImage"), &["large", "original", "small"]),
    })
}

/// The first available Kitsu image size, restricted to Kitsu's own image hosts.
fn kitsu_image(value: Option<&Value>, sizes: &[&str]) -> Option<String> {
    let images = value?;
    sizes.iter().find_map(|size| {
        let url = non_empty(images.get(*size))?;
        let parsed = reqwest::Url::parse(&url).ok()?;
        (parsed.scheme() == "https"
            && matches!(parsed.host_str(), Some("media.kitsu.app" | "media.kitsu.io")))
        .then_some(url)
    })
}

/// Kitsu synopses often end with a "(Source: …)" or "[Written by …]" credit
/// line; keep only the description itself.
fn parse_synopsis(value: Option<&Value>) -> Option<String> {
    let text = non_empty(value)?;
    let kept: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| {
            let lower = line.to_ascii_lowercase();
            !(lower.starts_with("(source") || lower.starts_with("[written") || lower.starts_with("source:"))
        })
        .collect();
    let synopsis = kept.join("\n").trim().to_owned();
    (!synopsis.is_empty()).then_some(synopsis)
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

fn valid_air_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes[0..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || !bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return false;
    }

    let (Ok(year), Ok(month), Ok(day)) = (
        value[0..4].parse::<u32>(),
        value[5..7].parse::<u32>(),
        value[8..10].parse::<u32>(),
    ) else {
        return false;
    };

    if year == 0 || !(1..=12).contains(&month) {
        return false;
    }

    let leap_year = year % 400 == 0 || (year % 4 == 0 && year % 100 != 0);
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap_year => 29,
        2 => 28,
        _ => return false,
    };

    (1..=days_in_month).contains(&day)
}

fn schedule_is_age_appropriate(metadata: &AnimeMetadata) -> bool {
    if metadata.nsfw == Some(true) {
        return false;
    }
    let Some(rating) = metadata.age_rating.as_deref() else {
        return false;
    };
    matches!(
        rating.trim().to_ascii_uppercase().as_str(),
        "G" | "PG" | "PG13" | "PG-13"
    )
}

fn json_u32(value: Option<&Value>) -> Option<u32> {
    let value = value?;
    value
        .as_u64()
        .and_then(|number| u32::try_from(number).ok())
        .or_else(|| value.as_str().and_then(|text| text.parse::<u32>().ok()))
}

fn parse_schedule_episode(record: &Value) -> Option<ScheduledEpisode> {
    let id = non_empty(record.get("id"))?;
    let attributes = record.get("attributes")?;
    let air_date = non_empty(
        attributes.get("airdate").or_else(|| attributes.get("airDate"))
    )?;
    if !valid_air_date(&air_date) {
        return None;
    }

    Some(ScheduledEpisode {
        id,
        number: json_u32(attributes.get("number"))
            .or_else(|| json_u32(attributes.get("relativeNumber"))),
        title: non_empty(attributes.get("canonicalTitle")),
        air_date,
    })
}

fn parse_schedule_episodes(records: &[Value], today: &str) -> Vec<ScheduledEpisode> {
    let mut seen = HashSet::new();
    let mut episodes: Vec<ScheduledEpisode> = records
        .iter()
        .filter_map(parse_schedule_episode)
        .filter(|episode| episode.air_date.as_str() >= today)
        .filter(|episode| seen.insert(episode.id.clone()))
        .collect();

    episodes.sort_by(|left, right| {
        left.air_date
            .cmp(&right.air_date)
            .then_with(|| left.number.cmp(&right.number))
            .then_with(|| left.id.cmp(&right.id))
    });
    episodes
}

pub(super) async fn anime_schedule(
    anime_url: String,
    anime_name: String,
    today: String,
) -> Result<AnimeSchedule, String> {
    if !valid_air_date(&today) {
        return Err("Invalid local calendar date".to_owned());
    }

    let Some(metadata) = anime_metadata(anime_url, anime_name).await else {
        return Ok(AnimeSchedule {
            matched: false,
            provider_url: None,
            episodes: Vec::new(),
        });
    };

    // Restricted or unclassified titles are not included in this teen-facing schedule.
    if !schedule_is_age_appropriate(&metadata) {
        return Ok(AnimeSchedule {
            matched: false,
            provider_url: None,
            episodes: Vec::new(),
        });
    }

    if metadata.provider_id.is_empty()
        || !metadata.provider_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Ok(AnimeSchedule {
            matched: false,
            provider_url: None,
            episodes: Vec::new(),
        });
    }

    let endpoint = format!(
        "{KITSU_API}/anime/{}/episodes?sort=-airdate&page%5Blimit%5D=20",
        metadata.provider_id
    );
    let payload = network::kitsu_json(&endpoint).await?;
    let records = payload
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "Invalid Kitsu episode schedule response".to_owned())?;
    let episodes = parse_schedule_episodes(records, &today);

    Ok(AnimeSchedule {
        matched: true,
        provider_url: Some(format!("https://kitsu.io/anime/{}", metadata.provider_id)),
        episodes,
    })
}

pub(super) async fn anime_metadata(anime_url: String, anime_name: String) -> Option<AnimeMetadata> {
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
    fn accepts_only_real_iso_calendar_dates() {
        assert!(valid_air_date("2024-02-29"));
        assert!(valid_air_date("2026-12-01"));
        assert!(!valid_air_date("2026-02-29"));
        assert!(!valid_air_date("2026-13-01"));
        assert!(!valid_air_date("2026-04-31"));
        assert!(!valid_air_date("2026-4-01"));
        assert!(!valid_air_date("not-a-date"));
        assert!(!valid_air_date("٢٠٢٦-12-01"));
    }

    #[test]
    fn schedule_contains_only_today_and_future_episodes_and_sorts_them() {
        let response = json!([
            {"id":"3","attributes":{"number":3,"canonicalTitle":"Later","airdate":"2026-12-05"}},
            {"id":"1","attributes":{"number":1,"canonicalTitle":"Past","airdate":"2026-11-30"}},
            {"id":"2","attributes":{"number":2,"canonicalTitle":"Today","airdate":"2026-12-01"}},
            {"id":"4","attributes":{"number":4,"canonicalTitle":"Invalid","airdate":"2026-02-31"}},
            {"id":"2","attributes":{"number":2,"canonicalTitle":"Duplicate","airdate":"2026-12-01"}}
        ]);
        let episodes = parse_schedule_episodes(response.as_array().unwrap(), "2026-12-01");

        assert_eq!(episodes.len(), 2);
        assert_eq!(episodes[0].id, "2");
        assert_eq!(episodes[0].title.as_deref(), Some("Today"));
        assert_eq!(episodes[1].id, "3");
        assert_eq!(episodes[1].air_date, "2026-12-05");
    }

    #[test]
    fn release_schedule_excludes_unknown_restricted_and_nsfw_ratings() {
        let allowed = AnimeMetadata {
            year: None,
            season: None,
            studio: None,
            status: None,
            score: None,
            provider: "kitsu".to_owned(),
            provider_id: "1".to_owned(),
            age_rating: Some("PG".to_owned()),
            maturity_rating: None,
            nsfw: Some(false),
            synopsis: None,
            poster: None,
            banner: None,
        };
        let mut restricted = allowed.clone();
        restricted.age_rating = Some("R".to_owned());
        let mut unclassified = allowed.clone();
        unclassified.age_rating = None;
        let mut flagged = allowed.clone();
        flagged.nsfw = Some(true);
        let mut missing_nsfw = allowed.clone();
        missing_nsfw.nsfw = None;

        assert!(schedule_is_age_appropriate(&allowed));
        assert!(schedule_is_age_appropriate(&missing_nsfw));
        assert!(!schedule_is_age_appropriate(&restricted));
        assert!(!schedule_is_age_appropriate(&unclassified));
        assert!(!schedule_is_age_appropriate(&flagged));
    }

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
                "averageRating": "84.2",
                "ageRating": "PG",
                "nsfw": false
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
        assert_eq!(metadata.age_rating.as_deref(), Some("PG"));
        assert_eq!(metadata.maturity_rating, Some(MaturityRating {
            value: "PG".to_owned(),
            region: None,
            source: "kitsu".to_owned(),
            source_id: "123".to_owned(),
        }));
        assert_eq!(metadata.nsfw, Some(false));
    }

    #[test]
    fn takes_the_largest_kitsu_poster_from_kitsu_hosts_only() {
        let metadata = parse_record(&json!({"id":"9","attributes":{
            "posterImage": {"large": "https://media.kitsu.app/anime/9/poster_image/large.jpg", "small": "https://media.kitsu.app/s.jpg"}
        }})).unwrap();
        assert_eq!(metadata.poster.as_deref(), Some("https://media.kitsu.app/anime/9/poster_image/large.jpg"));
        let foreign = parse_record(&json!({"id":"9","attributes":{
            "posterImage": {"large": "https://evil.test/large.jpg"}
        }})).unwrap();
        assert_eq!(foreign.poster, None);
    }

    #[test]
    fn takes_the_kitsu_cover_as_the_banner() {
        let metadata = parse_record(&json!({"id":"9","attributes":{
            "coverImage": {"original": "https://media.kitsu.app/anime/9/cover_image/original.jpg"}
        }})).unwrap();
        assert_eq!(metadata.banner.as_deref(), Some("https://media.kitsu.app/anime/9/cover_image/original.jpg"));
    }

    #[test]
    fn keeps_the_english_synopsis_without_its_source_credit() {
        let metadata = parse_record(&json!({"id":"9","attributes":{
            "synopsis": "Gol D. Roger was the King of the Pirates.\n\n(Source: Crunchyroll)"
        }})).unwrap();
        assert_eq!(metadata.synopsis.as_deref(), Some("Gol D. Roger was the King of the Pirates."));
    }

    #[test]
    fn missing_or_malformed_fields_remain_absent() {
        let metadata = parse_record(&json!({"id":"456","attributes":{}})).unwrap();

        assert_eq!(metadata.year, None);
        assert_eq!(metadata.season, None);
        assert_eq!(metadata.status, None);
        assert_eq!(metadata.score, None);
        assert_eq!(metadata.studio, None);
        assert_eq!(metadata.age_rating, None);
        assert_eq!(metadata.maturity_rating, None);
        assert_eq!(metadata.nsfw, None);
        assert!(parse_record(&json!({"attributes":{}})).is_none());
    }

    #[test]
    fn maturity_rating_keeps_the_exact_label_and_source_provenance() {
        let metadata = parse_record(&json!({
            "id": "789",
            "attributes": { "ageRating": "R18", "nsfw": true }
        })).unwrap();

        assert_eq!(metadata.maturity_rating, Some(MaturityRating {
            value: "R18".to_owned(),
            region: None,
            source: "kitsu".to_owned(),
            source_id: "789".to_owned(),
        }));
        assert_eq!(metadata.nsfw, Some(true));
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
