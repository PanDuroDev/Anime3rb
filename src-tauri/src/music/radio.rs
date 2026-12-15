//! Radio Browser API. Only working https streams: the webview plays https media only.

use super::*;

/// Public Radio Browser mirrors, tried in order.
const SERVERS: [&str; 3] = [
    "https://de1.api.radio-browser.info",
    "https://de2.api.radio-browser.info",
    "https://fi1.api.radio-browser.info",
];

fn valid_station_uuid(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

pub(super) fn map_station(value: &Value) -> Option<MusicStation> {
    if flag(value, "lastcheckok") != Some(true) {
        return None;
    }
    let url = https_field(value, "url_resolved")?;
    let uuid = text(value, "stationuuid").filter(|uuid| valid_station_uuid(uuid))?;
    let name = text(value, "name")?;
    let mut tags = Vec::new();
    for tag in text(value, "tags").unwrap_or_default().split(',') {
        let tag = tag.trim();
        if !tag.is_empty() && tag.chars().count() <= 40 && !tags.iter().any(|known: &String| known.eq_ignore_ascii_case(tag)) {
            tags.push(tag.to_owned());
        }
        if tags.len() == 8 {
            break;
        }
    }
    Some(MusicStation {
        id: format!("{SOURCE_RADIO}:{}", uuid.to_ascii_lowercase()),
        name,
        country: text(value, "country"),
        country_code: text(value, "countrycode").and_then(|code| normalize_country_code(&code)),
        tags,
        artwork: https_field(value, "favicon"),
        // Says HLS, whatever the audio inside: only some webviews play it, and
        // the address alone doesn't always tell.
        codec: if flag(value, "hls") == Some(true) {
            Some("HLS".to_owned())
        } else {
            text(value, "codec").filter(|codec| !codec.eq_ignore_ascii_case("unknown"))
        },
        bitrate: number(value, "bitrate").filter(|rate| *rate > 0.0 && *rate < 100_000.0).map(|rate| rate as u32),
        url,
    })
}

/// Working https stations, without the duplicates Radio Browser lists often.
pub(super) fn map_stations(value: &Value, limit: usize) -> Vec<MusicStation> {
    let mut urls = HashSet::new();
    let mut names = HashSet::new();
    value
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(map_station)
        .filter(|station| {
            let name = match_key(&station.name);
            urls.insert(station.url.clone()) && (name.is_empty() || names.insert(name))
        })
        .take(limit)
        .collect()
}

async fn stations(params: &[(&str, &str)], limit: usize) -> Result<Vec<MusicStation>, String> {
    // Ask for more than needed: insecure and broken stations are dropped here.
    let fetch_limit = (limit * 4).to_string();
    let mut query: Vec<(&str, &str)> = vec![
        ("hidebroken", "true"),
        ("is_https", "true"),
        ("order", "votes"),
        ("reverse", "true"),
        ("limit", &fetch_limit),
    ];
    query.extend_from_slice(params);
    let mut last_error = String::from("Radio Browser is unavailable");
    for server in SERVERS {
        let url = build_url(server, "/json/stations/search", &query)?;
        match get_json(url).await {
            Ok(value) if value.is_array() => return Ok(map_stations(&value, limit)),
            Ok(_) => last_error = "Radio Browser returned an unexpected payload".to_owned(),
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

pub(super) async fn top_voted(limit: usize) -> Result<Vec<MusicStation>, String> {
    stations(&[], limit).await
}

pub(super) async fn by_country(country_code: &str, limit: usize) -> Result<Vec<MusicStation>, String> {
    let code = normalize_country_code(country_code).ok_or_else(|| "Invalid country code".to_owned())?;
    stations(&[("countrycode", &code)], limit).await
}

pub(super) async fn search(query: &str, limit: usize) -> Result<Vec<MusicStation>, String> {
    stations(&[("name", query)], limit).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_only_working_https_stations() {
        let value = json!([
            {"stationuuid": "78012206-1aa1-11e9-a80b-52543be04c81", "name": "MANGORADIO",
             "url_resolved": "https://mangoradio.stream.laut.fm/mangoradio", "favicon": "https://mangoradio.de/logo.webp",
             "tags": "music, variety,,Music", "country": "Germany", "countrycode": "DE",
             "codec": "MP3", "bitrate": 128, "lastcheckok": 1},
            {"stationuuid": "aaaa-1", "name": "Plain HTTP", "url_resolved": "http://insecure.example/stream", "lastcheckok": 1},
            {"stationuuid": "aaaa-2", "name": "Broken", "url_resolved": "https://broken.example/stream", "lastcheckok": 0},
            {"stationuuid": "aaaa-3", "name": "Unchecked", "url_resolved": "https://unchecked.example/stream"},
            {"stationuuid": "bad uuid!", "name": "Bad id", "url_resolved": "https://bad.example/stream", "lastcheckok": 1},
            {"stationuuid": "bbbb-1", "name": "Mango Radio", "url_resolved": "https://other.example/stream", "lastcheckok": 1},
            {"stationuuid": "bbbb-2", "name": "Same URL", "url_resolved": "https://mangoradio.stream.laut.fm/mangoradio", "lastcheckok": 1},
            {"stationuuid": "CCCC-3", "name": "Nile FM", "url_resolved": "https://nile.example/live",
             "favicon": "http://nile.example/icon.png", "codec": "UNKNOWN", "bitrate": 0, "countrycode": "eg", "lastcheckok": true},
            "garbage"
        ]);
        let stations = map_stations(&value, 10);
        let names: Vec<_> = stations.iter().map(|station| station.name.as_str()).collect();
        assert_eq!(names, ["MANGORADIO", "Nile FM"]);
        let mango = &stations[0];
        assert_eq!(mango.id, "radio:78012206-1aa1-11e9-a80b-52543be04c81");
        assert_eq!(mango.tags, ["music", "variety"]);
        assert_eq!(mango.artwork.as_deref(), Some("https://mangoradio.de/logo.webp"));
        assert_eq!(mango.bitrate, Some(128));
        assert_eq!(mango.country_code.as_deref(), Some("DE"));
        let nile = &stations[1];
        assert_eq!(nile.id, "radio:cccc-3");
        assert_eq!(nile.artwork, None);
        assert_eq!(nile.codec, None);
        assert_eq!(nile.bitrate, None);
        assert_eq!(nile.country_code.as_deref(), Some("EG"));
        assert_eq!(map_stations(&value, 1).len(), 1);
        assert!(map_stations(&json!({"not": "an array"}), 5).is_empty());
    }
}
