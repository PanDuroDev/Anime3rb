//! LRCLIB synced and plain lyrics.

use super::*;

const API: &str = "https://lrclib.net/api";

/// Seconds and milliseconds of an LRC tag such as `01:02.34`, `1:02` or `01:02:340`.
fn parse_timestamp(tag: &str) -> Option<u64> {
    let (minutes, rest) = tag.split_once(':')?;
    let (seconds, fraction) = match rest.split_once(['.', ':']) {
        Some((seconds, fraction)) => (seconds, Some(fraction)),
        None => (rest, None),
    };
    let digits = |part: &str| !part.is_empty() && part.len() <= 6 && part.bytes().all(|byte| byte.is_ascii_digit());
    if !digits(minutes) || !digits(seconds) || seconds.len() > 2 || fraction.is_some_and(|part| !digits(part)) {
        return None;
    }
    let minutes: u64 = minutes.parse().ok()?;
    let seconds: u64 = seconds.parse().ok()?;
    if seconds >= 60 {
        return None;
    }
    let millis = match fraction {
        None => 0,
        Some(part) => {
            // ".5" is 500 ms, ".45" 450 ms, ".456" 456 ms; extra digits are dropped.
            let mut padded: String = part.chars().take(3).collect();
            while padded.len() < 3 {
                padded.push('0');
            }
            padded.parse::<u64>().ok()?
        }
    };
    Some(minutes * 60_000 + seconds * 1000 + millis)
}

/// Parses LRC text into lines sorted by time. A line may carry several
/// timestamps; `[offset:±ms]` is applied; other metadata tags are skipped.
pub(super) fn parse_lrc(lrc: &str) -> Vec<LyricLine> {
    let mut offset: i64 = 0;
    let mut lines: Vec<LyricLine> = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim_start_matches('\u{feff}').trim();
        let mut times = Vec::new();
        while let Some(after) = rest.strip_prefix('[') {
            let Some(end) = after.find(']') else { break };
            let tag = after[..end].trim();
            if let Some(time) = parse_timestamp(tag) {
                times.push(time);
            } else if let Some(value) = tag.strip_prefix("offset:") {
                offset = value.trim().parse().unwrap_or(offset);
            }
            rest = after[end + 1..].trim_start();
        }
        let text = rest.trim();
        for time in times {
            lines.push(LyricLine { time_ms: time, text: text.to_owned() });
        }
    }
    // LRC offsets are positive when lyrics should appear sooner.
    for line in &mut lines {
        line.time_ms = (line.time_ms as i64 - offset).max(0) as u64;
    }
    lines.sort_by_key(|line| line.time_ms);
    lines
}

/// Lyrics from one LRCLIB record, or `None` when it holds nothing usable.
pub(super) fn map_record(value: &Value) -> Option<MusicLyrics> {
    let instrumental = flag(value, "instrumental").unwrap_or(false);
    let synced = text(value, "syncedLyrics").map(|lrc| parse_lrc(&lrc)).filter(|lines| !lines.is_empty());
    let plain = text(value, "plainLyrics");
    (instrumental || synced.is_some() || plain.is_some()).then_some(MusicLyrics {
        synced,
        plain,
        instrumental,
        duration_seconds: number(value, "duration").filter(|seconds| *seconds > 0.0),
    })
}

/// Best search hit: synced lyrics first, then plain, then instrumental,
/// preferring records within 3 seconds of the known duration.
pub(super) fn best_search_record(records: &[Value], duration: Option<f64>) -> Option<MusicLyrics> {
    let close = |record: &Value| match (duration, number(record, "duration")) {
        (Some(wanted), Some(found)) => (wanted - found).abs() <= 3.0,
        _ => true,
    };
    let rank = |lyrics: &MusicLyrics| {
        if lyrics.synced.is_some() { 0 } else if lyrics.plain.is_some() { 1 } else { 2 }
    };
    let candidates: Vec<(bool, MusicLyrics)> = records
        .iter()
        .filter_map(|record| map_record(record).map(|lyrics| (close(record), lyrics)))
        .collect();
    let pool: Vec<&MusicLyrics> = if candidates.iter().any(|(close, _)| *close) {
        candidates.iter().filter(|(close, _)| *close).map(|(_, lyrics)| lyrics).collect()
    } else {
        candidates.iter().map(|(_, lyrics)| lyrics).collect()
    };
    pool.into_iter().min_by_key(|lyrics| rank(lyrics)).cloned()
}

/// A song title without what uploads add to it: "(Slowed)", "[Remix]",
/// "feat. …", "| Official Video" and the like. Lyrics sites list the song by
/// its plain name.
pub(super) fn plain_title(title: &str) -> String {
    static NOISE: OnceLock<regex::Regex> = OnceLock::new();
    let noise = NOISE.get_or_init(|| {
        regex::Regex::new(
            r"(?ix)
            \s*[(\[【（].*?[)\]】）]                                    # anything in brackets
            | \s*[|｜/].*$                                           # | Official Video …
            | \s+(?:feat\.?|ft\.?|featuring)\s.*$                   # feat. …
            | \s+-\s+(?:slowed|sped\s*up|reverb|remix|nightcore|lyrics?|tiktok|official).*$
            | \s+(?:slowed(?:\s*\+?\s*reverb)?|sped\s*up|nightcore)\s*$",
        )
        .expect("valid title pattern")
    });
    let cleaned = noise.replace_all(title, "");
    let cleaned = cleaned.trim().trim_matches(|c: char| c == '-' || c == '–' || c == '—').trim();
    if cleaned.is_empty() { title.trim().to_owned() } else { cleaned.to_owned() }
}

fn fold(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Search hits whose title is the song's plain title, the same artist's
/// first. Anything else is another song and is left out.
pub(super) fn matching_records(records: &[Value], title: &str, artist: &str) -> Vec<Value> {
    let wanted = fold(title);
    let artist = fold(artist);
    let same_title: Vec<&Value> = records
        .iter()
        .filter(|record| text(record, "trackName").is_some_and(|name| fold(&plain_title(&name)) == wanted))
        .collect();
    let same_artist = |record: &&Value| {
        let found = fold(&text(record, "artistName").unwrap_or_default());
        !artist.is_empty() && !found.is_empty() && (artist.contains(&found) || found.contains(&artist))
    };
    let mut ordered: Vec<Value> = same_title.iter().filter(|record| same_artist(record)).map(|record| (*record).clone()).collect();
    if ordered.is_empty() {
        ordered = same_title.into_iter().cloned().collect();
    }
    ordered
}

pub(super) async fn find(
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration: Option<f64>,
) -> Result<Option<MusicLyrics>, String> {
    let title = title.trim();
    let artist = artist.trim();
    if title.is_empty() || title.chars().count() > 300 || artist.chars().count() > 300 {
        return Ok(None);
    }
    let duration = duration.filter(|seconds| seconds.is_finite() && *seconds > 0.0 && *seconds < 86_400.0);
    let duration_text = duration.map(|seconds| (seconds.round() as u64).to_string());

    if !artist.is_empty() {
        let mut params = vec![("track_name", title), ("artist_name", artist)];
        if let Some(album) = album.map(str::trim).filter(|album| !album.is_empty()) {
            params.push(("album_name", album));
        }
        if let Some(duration) = &duration_text {
            params.push(("duration", duration));
        }
        if let Some(record) = get_json_or_404(build_url(API, "/get", &params)?).await?
            && let Some(lyrics) = map_record(&record)
        {
            return Ok(Some(lyrics));
        }
    }

    let mut params = vec![("track_name", title)];
    if !artist.is_empty() {
        params.push(("artist_name", artist));
    }
    let records = get_json_or_404(build_url(API, "/search", &params)?).await?.unwrap_or(Value::Null);
    if let Some(lyrics) = best_search_record(records.as_array().map(Vec::as_slice).unwrap_or(&[]), duration) {
        return Ok(Some(lyrics));
    }

    // Titles from YouTube carry "(Slowed)", "[Remix]" and the like, and the
    // artist may be a channel's name: search the plain title on its own and
    // keep only hits with that title, the same artist's first. Slowed and
    // remixed versions run longer, so the duration isn't held to.
    let plain = plain_title(title);
    if plain.chars().count() < 2 {
        return Ok(None);
    }
    let records = get_json_or_404(build_url(API, "/search", &[("track_name", plain.as_str())])?)
        .await?
        .unwrap_or(Value::Null);
    let matching = matching_records(records.as_array().map(Vec::as_slice).unwrap_or(&[]), &plain, artist);
    Ok(best_search_record(&matching[..matching.len().min(10)], None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn line(time_ms: u64, text: &str) -> LyricLine {
        LyricLine { time_ms, text: text.to_owned() }
    }

    /// Real LRCLIB lookups for YouTube-style titles; run with --ignored.
    #[tokio::test]
    #[ignore]
    async fn live_youtube_titles() {
        for (title, artist) in [
            ("The City Holds My Heart ( Remix )", "Ghostly Kisses"),
            ("Gurenge", "LiSA Official YouTube"),
            ("MONTAGEM VANDELA (Slowed)", "DJ"),
        ] {
            let found = find(title, artist, None, Some(200.0)).await.expect("LRCLIB answers");
            println!("{title} / {artist}: {}", match &found {
                Some(lyrics) if lyrics.synced.is_some() => "synced",
                Some(lyrics) if lyrics.plain.is_some() => "plain",
                Some(_) => "instrumental",
                None => "none",
            });
        }
    }

    #[test]
    fn plain_titles_drop_what_uploads_add() {
        assert_eq!(plain_title("MONTAGEM VANDELA (Slowed)"), "MONTAGEM VANDELA");
        assert_eq!(plain_title("The City Holds My Heart ( Remix )"), "The City Holds My Heart");
        assert_eq!(plain_title("Idol [Official Video] | YOASOBI"), "Idol");
        assert_eq!(plain_title("Song feat. Someone"), "Song");
        assert_eq!(plain_title("Gurenge - Slowed + Reverb"), "Gurenge");
        assert_eq!(plain_title("Kaikai Kitan sped up"), "Kaikai Kitan");
        assert_eq!(plain_title("(Intro)"), "(Intro)");
        assert_eq!(plain_title("Gurenge"), "Gurenge");
    }

    #[test]
    fn keeps_only_hits_with_the_same_title_the_artist_first() {
        let records = vec![
            json!({ "trackName": "The City Holds My Heart", "artistName": "Someone Else", "plainLyrics": "b" }),
            json!({ "trackName": "Another Song", "artistName": "Ghostly Kisses", "plainLyrics": "c" }),
            json!({ "trackName": "The City Holds My Heart (Live)", "artistName": "Ghostly Kisses", "plainLyrics": "a" }),
        ];
        let found = matching_records(&records, "The City Holds My Heart", "Ghostly Kisses - Topic");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0]["plainLyrics"], "a");
        let found = matching_records(&records, "The City Holds My Heart", "A Channel");
        assert_eq!(found.len(), 2);
        assert!(matching_records(&records, "Nothing Like It", "").is_empty());
    }

    #[test]
    fn parses_timestamps() {
        assert_eq!(parse_timestamp("00:12.34"), Some(12_340));
        assert_eq!(parse_timestamp("01:02.5"), Some(62_500));
        assert_eq!(parse_timestamp("1:02.456"), Some(62_456));
        assert_eq!(parse_timestamp("1:02.4567"), Some(62_456));
        assert_eq!(parse_timestamp("10:00"), Some(600_000));
        assert_eq!(parse_timestamp("01:02:34"), Some(62_340));
        assert_eq!(parse_timestamp("ar:Someone"), None);
        assert_eq!(parse_timestamp("00:75.00"), None);
        assert_eq!(parse_timestamp("00:1x.00"), None);
        assert_eq!(parse_timestamp(""), None);
    }

    #[test]
    fn parses_lrc_with_repeats_and_metadata() {
        let lrc = "\u{feff}[ar:Ikimono-gakari]\n[ti:Blue Bird]\n[00:20.50]Second\n[00:10.00][00:30.00] Chorus \n\n[00:15.25]\nno tag line\n[00:40.1]Last";
        assert_eq!(
            parse_lrc(lrc),
            vec![
                line(10_000, "Chorus"),
                line(15_250, ""),
                line(20_500, "Second"),
                line(30_000, "Chorus"),
                line(40_100, "Last"),
            ]
        );
    }

    #[test]
    fn applies_offset() {
        assert_eq!(parse_lrc("[offset:+500]\n[00:01.00]a\n[00:00.20]b"), vec![line(0, "b"), line(500, "a")]);
        assert_eq!(parse_lrc("[offset:-250]\n[00:01.00]a"), vec![line(1250, "a")]);
        assert!(parse_lrc("just text\n[ar:x]").is_empty());
    }

    #[test]
    fn maps_records() {
        let record = json!({"instrumental": false, "plainLyrics": "a\nb", "syncedLyrics": "[00:01.00]a\n[00:02.00]b"});
        let lyrics = map_record(&record).unwrap();
        assert_eq!(lyrics.synced.as_ref().map(Vec::len), Some(2));
        assert_eq!(lyrics.plain.as_deref(), Some("a\nb"));
        assert!(!lyrics.instrumental);

        let instrumental = map_record(&json!({"instrumental": true, "plainLyrics": null, "syncedLyrics": null})).unwrap();
        assert!(instrumental.instrumental && instrumental.synced.is_none() && instrumental.plain.is_none());
        assert!(map_record(&json!({"instrumental": false, "plainLyrics": "", "syncedLyrics": null})).is_none());
        assert!(map_record(&json!("garbage")).is_none());
    }

    #[test]
    fn picks_best_search_record() {
        let records = vec![
            json!({"duration": 300.0, "syncedLyrics": "[00:01.00]far"}),
            json!({"duration": 225.0, "plainLyrics": "plain close"}),
            json!({"duration": 224.0, "syncedLyrics": "[00:01.00]close"}),
        ];
        let best = best_search_record(&records, Some(223.6)).unwrap();
        assert_eq!(best.synced.unwrap()[0].text, "close");
        let best = best_search_record(&records[..2], Some(223.6)).unwrap();
        assert_eq!(best.plain.as_deref(), Some("plain close"));
        let best = best_search_record(&records[..1], Some(10.0)).unwrap();
        assert_eq!(best.synced.unwrap()[0].text, "far");
        assert!(best_search_record(&[], None).is_none());
    }
}
