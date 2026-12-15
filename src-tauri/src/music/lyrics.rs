//! LRCLIB lyrics: timed word by word where someone has timed them so, else
//! line by line, else plain.

use super::*;
use serde::Deserialize;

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
            lines.push(LyricLine { time_ms: time, text: text.to_owned(), end_ms: None, words: Vec::new() });
        }
    }
    // LRC offsets are positive when lyrics should appear sooner.
    for line in &mut lines {
        line.time_ms = (line.time_ms as i64 - offset).max(0) as u64;
    }
    lines.sort_by_key(|line| line.time_ms);
    lines
}

/// LRCLIB's "lyricsfile": YAML with the lines, their ends and, in songs timed
/// word by word, each word's start.
#[derive(Deserialize)]
struct LyricsFile {
    #[serde(default)]
    lines: Vec<FileLine>,
}

#[derive(Deserialize)]
struct FileLine {
    #[serde(default)]
    text: String,
    start_ms: u64,
    #[serde(default)]
    end_ms: Option<u64>,
    #[serde(default)]
    words: Vec<FileWord>,
}

#[derive(Deserialize)]
struct FileWord {
    #[serde(default)]
    text: String,
    start_ms: u64,
    #[serde(default)]
    end_ms: Option<u64>,
}

const LYRICS_FILE_LIMIT: usize = 512 * 1024;
/// Words come without an end: one is sung until the next starts, but no
/// longer than this, so a rest inside a line isn't taken for a held note.
const LONGEST_WORD_MS: u64 = 3000;

/// A line's words with their ends, cut from the line's own text so that
/// together they are exactly that text. Empty when they don't belong to it or
/// their times run backwards.
fn line_words(text: &str, end_ms: Option<u64>, words: &[FileWord]) -> Vec<LyricWord> {
    let letters = |text: &str| text.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    let words: Vec<&FileWord> = words.iter().filter(|word| !word.text.trim().is_empty()).collect();
    let spoken: String = words.iter().map(|word| letters(&word.text)).collect();
    if words.is_empty() || spoken != letters(text) || words.windows(2).any(|pair| pair[0].start_ms > pair[1].start_ms) {
        return Vec::new();
    }
    let mut rest = text;
    let mut timed = Vec::with_capacity(words.len());
    for (index, word) in words.iter().enumerate() {
        // This word's letters, and the space up to the next word.
        let mut left = letters(&word.text).chars().count();
        let cut = rest
            .char_indices()
            .find(|(_, c)| {
                if c.is_whitespace() {
                    return false;
                }
                if left == 0 {
                    return true;
                }
                left -= 1;
                false
            })
            .map_or(rest.len(), |(at, _)| at);
        let (own, after) = rest.split_at(cut);
        rest = after;
        let next = words.get(index + 1).map(|next| next.start_ms).or(end_ms);
        let end = word.end_ms.or(next).unwrap_or(word.start_ms + 600);
        let end = end.min(word.start_ms + LONGEST_WORD_MS).max(word.start_ms);
        timed.push(LyricWord { start_ms: word.start_ms, end_ms: end, text: own.to_owned() });
    }
    timed
}

/// Lines from a lyricsfile that is timed word by word; `None` for any other,
/// whose LRC says the same.
pub(super) fn parse_lyrics_file(file: &str) -> Option<Vec<LyricLine>> {
    if file.len() > LYRICS_FILE_LIMIT {
        return None;
    }
    let file: LyricsFile = serde_yaml_ng::from_str(file).ok()?;
    let mut lines: Vec<LyricLine> = file
        .lines
        .into_iter()
        .map(|line| {
            let text = line.text.trim().to_owned();
            let end_ms = line.end_ms.filter(|end| *end >= line.start_ms);
            let words = line_words(&text, end_ms, &line.words);
            LyricLine { time_ms: line.start_ms, text, end_ms, words }
        })
        .collect();
    lines.sort_by_key(|line| line.time_ms);
    lines.iter().any(|line| !line.words.is_empty()).then_some(lines)
}

fn has_words(lyrics: &MusicLyrics) -> bool {
    lyrics.synced.as_ref().is_some_and(|lines| lines.iter().any(|line| !line.words.is_empty()))
}

/// Lyrics from one LRCLIB record, or `None` when it holds nothing usable.
pub(super) fn map_record(value: &Value) -> Option<MusicLyrics> {
    let instrumental = flag(value, "instrumental").unwrap_or(false);
    let synced = text(value, "lyricsfile")
        .and_then(|file| parse_lyrics_file(&file))
        .or_else(|| text(value, "syncedLyrics").map(|lrc| parse_lrc(&lrc)))
        .filter(|lines| !lines.is_empty());
    let plain = text(value, "plainLyrics");
    (instrumental || synced.is_some() || plain.is_some()).then_some(MusicLyrics {
        synced,
        plain,
        instrumental,
        duration_seconds: number(value, "duration").filter(|seconds| *seconds > 0.0),
        other_version: false,
    })
}

/// What kind of version a title names: "remix", "slowed", "live"… sorted, and
/// empty for the song itself. A remix can be as long as the original and still
/// start singing seconds later, so length alone doesn't tell them apart.
fn version_tags(title: &str) -> Vec<String> {
    static TAGS: OnceLock<regex::Regex> = OnceLock::new();
    let tags = TAGS.get_or_init(|| {
        regex::Regex::new(
            r"(?ix)
            \b(remix|slowed|sped\s*up|speed\s*up|nightcore|reverb|mashup)\b
            # Ordinary words, which only name a version when set apart.
            | [(\[【（][^)\]】）]*?\b(live|acoustic|cover|instrumental|karaoke|demo|piano|orchestral|edit|tv\s*size)\b
            | \s-\s+(live\s+(?:at|from|in|version)|acoustic|instrumental|karaoke|demo|tv\s*size)\b",
        )
        .expect("valid version pattern")
    });
    let mut found: Vec<String> = tags
        .captures_iter(title)
        .filter_map(|hit| hit.iter().skip(1).flatten().next().map(|tag| tag.as_str().to_lowercase()))
        .map(|tag| if tag.starts_with("live") { "live".to_owned() } else { tag.split_whitespace().collect::<String>().replace("speedup", "spedup") })
        .collect();
    found.sort();
    found.dedup();
    found
}

/// Lengths this close are the same recording.
const SAME_LENGTH_S: f64 = 2.0;

/// Best search hit for `title`: the same version and length first, then timed
/// by word, by line, plain and instrumental, then the closest length. Lyrics
/// of another version are marked so.
pub(super) fn best_search_record(records: &[Value], title: &str, duration: Option<f64>) -> Option<MusicLyrics> {
    let version = version_tags(title);
    let rank = |lyrics: &MusicLyrics| {
        if has_words(lyrics) { 0 } else if lyrics.synced.is_some() { 1 } else if lyrics.plain.is_some() { 2 } else { 3 }
    };
    records
        .iter()
        .filter_map(|record| {
            let mut lyrics = map_record(record)?;
            lyrics.other_version = version_tags(&text(record, "trackName").unwrap_or_default()) != version;
            let apart = match (duration, number(record, "duration")) {
                (Some(wanted), Some(found)) => (wanted - found).abs(),
                _ => 0.0,
            };
            let key = (lyrics.other_version, apart > SAME_LENGTH_S, rank(&lyrics), (apart * 1000.0) as u64);
            Some((key, lyrics))
        })
        .min_by_key(|(key, _)| *key)
        .map(|(_, lyrics)| lyrics)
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

fn latin_only(lines: &[LyricLine]) -> bool {
    lines.iter().all(|line| line.text.chars().all(|c| !c.is_alphabetic() || (c as u32) < 0x250))
}

/// The same recording's lyrics timed by word, for lyrics that only have their
/// lines timed. A record qualifies when it has the same title and artist, is
/// as long, and most of its lines start when the known ones do: word times of
/// another cut would be worse than none. Lyrics in the same script win over a
/// romanised copy.
pub(super) fn word_timed_record(records: &[Value], title: &str, artist: &str, known: &MusicLyrics) -> Option<MusicLyrics> {
    let length = known.duration_seconds?;
    let lines = known.synced.as_ref()?;
    let aligned = |other: &[LyricLine]| {
        let sung: Vec<&LyricLine> = other.iter().filter(|line| !line.text.is_empty()).collect();
        let together = sung
            .iter()
            .filter(|line| lines.iter().any(|own| own.time_ms.abs_diff(line.time_ms) <= 1000))
            .count();
        !sung.is_empty() && together * 10 >= sung.len() * 7
    };
    let artist = fold(artist);
    records
        .iter()
        .filter(|record| text(record, "trackName").is_some_and(|name| fold(&plain_title(&name)) == fold(&plain_title(title))))
        .filter(|record| {
            let found = fold(&text(record, "artistName").unwrap_or_default());
            !found.is_empty() && (artist.contains(&found) || found.contains(&artist))
        })
        .filter(|record| version_tags(&text(record, "trackName").unwrap_or_default()) == version_tags(title))
        .filter(|record| number(record, "duration").is_some_and(|found| (found - length).abs() <= SAME_LENGTH_S))
        .filter_map(map_record)
        .filter(|lyrics| has_words(lyrics) && lyrics.synced.as_ref().is_some_and(|other| aligned(other)))
        .min_by_key(|lyrics| lyrics.synced.as_ref().is_some_and(|other| latin_only(other) != latin_only(lines)))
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
            if lyrics.synced.is_none() || has_words(&lyrics) {
                return Ok(Some(lyrics));
            }
            // Timed by line: someone may have timed the same recording by word.
            let params = [("track_name", title), ("artist_name", artist)];
            let records = get_json_or_404(build_url(API, "/search", &params)?).await.ok().flatten().unwrap_or(Value::Null);
            let records = records.as_array().map(Vec::as_slice).unwrap_or(&[]);
            return Ok(Some(word_timed_record(records, title, artist, &lyrics).unwrap_or(lyrics)));
        }
    }

    let mut params = vec![("track_name", title)];
    if !artist.is_empty() {
        params.push(("artist_name", artist));
    }
    let records = get_json_or_404(build_url(API, "/search", &params)?).await?.unwrap_or(Value::Null);
    if let Some(lyrics) = best_search_record(records.as_array().map(Vec::as_slice).unwrap_or(&[]), title, duration) {
        return Ok(Some(lyrics));
    }

    // Titles from YouTube carry "(Slowed)", "[Remix]" and the like, and the
    // artist may be a channel's name: search the plain title on its own and
    // keep only hits with that title, the same artist's first. Slowed and
    // remixed versions run longer, so a hit of another length will do when
    // none is as long.
    let plain = plain_title(title);
    if plain.chars().count() < 2 {
        return Ok(None);
    }
    let records = get_json_or_404(build_url(API, "/search", &[("track_name", plain.as_str())])?)
        .await?
        .unwrap_or(Value::Null);
    let matching = matching_records(records.as_array().map(Vec::as_slice).unwrap_or(&[]), &plain, artist);
    Ok(best_search_record(&matching[..matching.len().min(20)], title, duration))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn line(time_ms: u64, text: &str) -> LyricLine {
        LyricLine { time_ms, text: text.to_owned(), end_ms: None, words: Vec::new() }
    }

    const FILE: &str = "version: '1.0'\nlines:\n- text: one two\n  start_ms: 1000\n  end_ms: 9000\n  words:\n  - text: 'one '\n    start_ms: 1000\n  - text: two\n    start_ms: 1500\n- text: 99\n  start_ms: 10000\n  end_ms: 11000\nplain: |-\n  one two\n  99\n";

    #[test]
    fn reads_word_times_from_a_lyricsfile() {
        let lines = parse_lyrics_file(FILE).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].end_ms, Some(9000));
        let words: Vec<_> = lines[0].words.iter().map(|word| (word.text.as_str(), word.start_ms, word.end_ms)).collect();
        // The last word ends on its own, not after the 7.5 s the line stays.
        assert_eq!(words, [("one ", 1000, 1500), ("two", 1500, 4500)]);
        assert_eq!((lines[1].text.as_str(), lines[1].words.len()), ("99", 0));
        assert!(parse_lyrics_file("lines:\n- text: a\n  start_ms: 1\n").is_none(), "lines only: the LRC is used");
        assert!(parse_lyrics_file("lines: [").is_none());
        assert!(parse_lyrics_file("").is_none());
    }

    #[test]
    fn a_remix_never_takes_the_originals_times() {
        assert!(version_tags("The City Holds My Heart").is_empty());
        assert!(version_tags("Live Forever").is_empty());
        assert!(version_tags("Idol [Official Video]").is_empty());
        assert_eq!(version_tags("The City Holds My Heart ( Remix )"), ["remix"]);
        assert_eq!(version_tags("Song (Slowed + Reverb)"), ["reverb", "slowed"]);
        assert_eq!(version_tags("Song (Sped Up)"), version_tags("Song speed up"));
        assert_eq!(version_tags("Song (Live at Wembley)"), version_tags("Song - Live from Paris"));
        let record = |name: &str, duration: f64, lrc: &str| json!({ "trackName": name, "duration": duration, "syncedLyrics": lrc });
        let original = record("Song", 251.0, "[00:01.50]Babe");
        let remix = record("Song (Remix)", 240.0, "[00:20.00]Babe");
        let pick = |records: &[Value], title: &str| {
            let lyrics = best_search_record(records, title, Some(252.0)).unwrap();
            (lyrics.synced.unwrap()[0].time_ms, lyrics.other_version)
        };
        // As long as the original, and still not it.
        assert_eq!(pick(std::slice::from_ref(&original), "Song ( Remix )"), (1500, true));
        assert_eq!(pick(&[original.clone(), remix.clone()], "Song ( Remix )"), (20_000, false));
        assert_eq!(pick(&[remix, original], "Song"), (1500, false));
    }

    #[test]
    fn words_always_add_up_to_their_line() {
        let word = |text: &str, start_ms| FileWord { text: text.to_owned(), start_ms, end_ms: None };
        let joined = |words: &[LyricWord]| words.iter().map(|word| word.text.as_str()).collect::<String>();
        // Spaces come from the line when the words leave them out; syllables stay joined.
        let words = line_words("نور العين, baby", Some(3000), &[word("نور", 0), word("العين,", 500), word("ba", 900), word("by", 1200)]);
        assert_eq!(joined(&words), "نور العين, baby");
        assert_eq!(words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>(), ["نور ", "العين, ", "ba", "by"]);
        assert!(line_words("other text", None, &[word("words", 0)]).is_empty());
        assert!(line_words("a b", None, &[word("a ", 500), word("b", 100)]).is_empty(), "times run backwards");
    }

    #[test]
    fn takes_word_times_only_from_the_same_recording() {
        let file = |shift: u64, text: &str| {
            format!("lines:\n- text: {text}\n  start_ms: {}\n  words:\n  - text: {text}\n    start_ms: {}\n", 5000 + shift, 5000 + shift)
        };
        let record = |artist: &str, duration: f64, file: String| {
            json!({ "trackName": "Gurenge", "artistName": artist, "duration": duration, "lyricsfile": file })
        };
        let known = map_record(&json!({ "duration": 235.0, "syncedLyrics": "[00:05.20]強く" })).unwrap();
        let pick = |records: &[Value]| {
            word_timed_record(records, "Gurenge", "LiSA", &known).map(|lyrics| lyrics.synced.unwrap()[0].text.clone())
        };
        assert_eq!(pick(&[record("LiSA", 235.0, file(0, "tsuyoku")), record("LiSA", 236.0, file(0, "強く"))]).as_deref(), Some("強く"));
        assert_eq!(pick(&[record("LiSA", 235.0, file(0, "tsuyoku"))]).as_deref(), Some("tsuyoku"));
        assert!(pick(&[record("LiSA", 89.0, file(0, "強く"))]).is_none(), "another length");
        assert!(pick(&[record("LiSA", 235.0, file(4000, "強く"))]).is_none(), "another timing");
        assert!(pick(&[record("Someone", 235.0, file(0, "強く"))]).is_none(), "another artist");
    }

    /// Real LRCLIB lookups for YouTube-style titles; run with --ignored.
    #[tokio::test]
    #[ignore]
    async fn live_versions() {
        for (title, length) in [
            ("The City Holds My Heart ( Remix )", 252.0),
            ("The City Holds My Heart (Official Video)", 256.0),
            ("The City Holds My Heart", 243.0),
            ("The City Holds My Heart [Slowed Down]", 304.0),
        ] {
            let lyrics = find(title, "Ghostly Kisses", None, Some(length)).await.unwrap().unwrap();
            let words = has_words(&lyrics);
            let first = lyrics.synced.as_ref().and_then(|lines| lines.first()).map(|line| line.time_ms);
            println!("{title} {length}: first {first:?} of {:?}, other version {}, words {words}", lyrics.duration_seconds, lyrics.other_version);
        }
    }

    #[tokio::test]
    #[ignore = "talks to LRCLIB"]
    async fn live_youtube_titles() {
        for (title, artist) in [
            ("The City Holds My Heart ( Remix )", "Ghostly Kisses"),
            ("Gurenge", "LiSA Official YouTube"),
            ("MONTAGEM VANDELA (Slowed)", "DJ"),
            ("紅蓮華", "LiSA"),
            ("アイドル", "YOASOBI"),
            ("Blinding Lights", "The Weeknd"),
            ("Believer", "Imagine Dragons"),
        ] {
            let found = find(title, artist, None, Some(if artist == "The Weeknd" { 200.0 } else { 235.0 })).await.expect("LRCLIB answers");
            println!("{title} / {artist}: {}", match &found {
                Some(lyrics) if has_words(lyrics) => "by word",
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
        let best = best_search_record(&records, "", Some(223.6)).unwrap();
        assert_eq!(best.synced.unwrap()[0].text, "close");
        let best = best_search_record(&records[..2], "", Some(223.6)).unwrap();
        assert_eq!(best.plain.as_deref(), Some("plain close"));
        let best = best_search_record(&records[..1], "", Some(10.0)).unwrap();
        assert_eq!(best.synced.unwrap()[0].text, "far");
        assert!(best_search_record(&[], "", None).is_none());
    }
}
