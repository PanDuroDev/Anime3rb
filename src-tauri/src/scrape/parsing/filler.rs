use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::super::FillerInfo;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct FillerSourceRecord {
    pub(crate) status: String,
    #[serde(default)]
    pub(crate) source_count: Option<u32>,
    #[serde(default)]
    pub(crate) note: Option<String>,
}

pub(crate) fn json_records(payload: &Value) -> Option<&Vec<Value>> {
    payload
        .as_array()
        .or_else(|| payload.get("items").and_then(Value::as_array))
}

pub(crate) fn json_id(value: Option<&Value>) -> Option<String> {
    value.and_then(|item| {
        item.as_u64()
            .map(|number| number.to_string())
            .or_else(|| item.as_str().map(str::to_string))
    })
}

pub(crate) fn normalized_filler_status(value: &str) -> Option<String> {
    match value.trim().to_ascii_lowercase().as_str() {
        "filler" => Some("filler".to_string()),
        "mixed" => Some("mixed".to_string()),
        "anime-canon" => Some("anime-canon".to_string()),
        "canon" => Some("canon".to_string()),
        _ => None,
    }
}

pub(crate) fn combine_filler_records(
    anifillerpedia: Option<&FillerSourceRecord>,
    fillerlists: Option<&FillerSourceRecord>,
) -> Option<super::super::FillerInfo> {
    let (status, sources, note, source_count) = match (anifillerpedia, fillerlists) {
        (Some(first), Some(second)) if first.status == second.status => (
            first.status.clone(),
            vec!["AniFillerPedia".to_string(), "FillerLists".to_string()],
            first.note.clone(),
            first.source_count,
        ),
        (Some(first), Some(second)) => (
            "disputed".to_string(),
            vec!["AniFillerPedia".to_string(), "FillerLists".to_string()],
            Some(format!(
                "AniFillerPedia: {}; FillerLists: {}",
                first.status, second.status
            )),
            first.source_count,
        ),
        (Some(record), None) => (
            record.status.clone(),
            vec!["AniFillerPedia".to_string()],
            record.note.clone(),
            record.source_count,
        ),
        (None, Some(record)) => (
            record.status.clone(),
            vec!["FillerLists".to_string()],
            None,
            None,
        ),
        (None, None) => return None,
    };

    Some(FillerInfo {
        status,
        sources,
        source_count,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_array_and_items_envelopes_but_rejects_unsupported_shapes() {
        let direct = json!([{"id": 1}]);
        let wrapped = json!({"items": [{"id": 2}]});
        let malformed = json!({"items": "not-an-array"});
        assert_eq!(json_records(&direct).unwrap().len(), 1);
        assert_eq!(json_records(&wrapped).unwrap()[0]["id"], 2);
        assert!(json_records(&malformed).is_none());
        assert!(json_records(&json!({"data": []})).is_none());
    }

    #[test]
    fn deserializes_optional_provider_fields_and_rejects_malformed_records() {
        let record: FillerSourceRecord =
            serde_json::from_value(json!({"status": "canon"})).unwrap();
        assert_eq!(record.status, "canon");
        assert_eq!(record.source_count, None);
        assert_eq!(record.note, None);

        assert!(serde_json::from_value::<FillerSourceRecord>(json!({"status": 42})).is_err());
        assert!(serde_json::from_value::<FillerSourceRecord>(json!({"source_count": 2})).is_err());
    }

    #[test]
    fn parses_only_supported_identifier_representations() {
        assert_eq!(json_id(Some(&json!(42))).as_deref(), Some("42"));
        assert_eq!(json_id(Some(&json!("42"))).as_deref(), Some("42"));
        assert!(json_id(Some(&json!(true))).is_none());
        assert!(json_id(None).is_none());
    }

    #[test]
    fn normalizes_known_statuses_and_rejects_unknown_provider_values() {
        assert_eq!(normalized_filler_status(" FILLER "), Some("filler".to_string()));
        assert_eq!(normalized_filler_status("anime-canon"), Some("anime-canon".to_string()));
        assert_eq!(normalized_filler_status("special"), None);
        assert_eq!(normalized_filler_status(""), None);
    }

    #[test]
    fn combines_conflicting_provider_records_without_hiding_the_dispute() {
        let first = FillerSourceRecord {
            status: "filler".to_string(),
            source_count: Some(4),
            note: None,
        };
        let second = FillerSourceRecord {
            status: "canon".to_string(),
            source_count: Some(6),
            note: None,
        };
        let merged = combine_filler_records(Some(&first), Some(&second)).unwrap();
        assert_eq!(merged.status, "disputed");
        assert_eq!(merged.sources, vec!["AniFillerPedia", "FillerLists"]);
        assert_eq!(merged.note.as_deref(), Some("AniFillerPedia: filler; FillerLists: canon"));
    }
}
