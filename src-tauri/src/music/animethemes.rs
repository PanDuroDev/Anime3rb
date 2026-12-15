//! AnimeThemes GraphQL API: full anime openings and endings (audio is Ogg
//! Vorbis). Docs: https://api-docs.animethemes.moe/graphql/intro/

use super::*;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

const API: &str = "https://rs.animethemes.moe/graphql";
/// The season's themes hardly change within the hour.
const SEASON_FRESH: Duration = Duration::from_secs(60 * 60);
/// How long to leave the API alone when it doesn't say.
const DEFAULT_PAUSE: Duration = Duration::from_secs(60);
const MAX_PAUSE: Duration = Duration::from_secs(10 * 60);
const MAX_LINKS: usize = 4000;

const THEME_FIELDS: &str = "type sequence slug \
    song { title { romaji native } staff { relevance role alias artist { name { main } } } } \
    entries { nsfw spoiler videos { nodes { audio { id link mimetype } } } }";

fn anime_fields() -> String {
    format!("title {{ romaji english native }} synonyms {{ text }} imagesV2 {{ facet link }} themes {{ {THEME_FIELDS} }}")
}

// ---------------------------------------------------------------- requests

/// Set when the API asks for fewer requests; none are sent until then.
static PAUSED_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);

/// What a `Retry-After` header asks for, within reason.
fn pause_for(retry_after: Option<&str>) -> Duration {
    retry_after
        .and_then(|value| value.trim().parse().ok())
        .map(|seconds| Duration::from_secs(seconds).clamp(Duration::from_secs(1), MAX_PAUSE))
        .unwrap_or(DEFAULT_PAUSE)
}

fn busy() -> String {
    "AnimeThemes is getting too many requests; try again in a minute".to_owned()
}

/// GraphQL reports its errors in a successful answer, beside a null `data`.
fn answer_data(mut answer: Value) -> Result<Value, String> {
    match answer.get_mut("data").map(Value::take) {
        Some(data) if !data.is_null() => Ok(data),
        _ => {
            let message = array(&answer, "errors").iter().find_map(|error| text(error, "message"));
            Err(format!("AnimeThemes: {}", message.unwrap_or_else(|| "no data".to_owned())))
        }
    }
}

async fn ask(query: &str, variables: Value) -> Result<Value, String> {
    if PAUSED_UNTIL.lock().unwrap_or_else(|lock| lock.into_inner()).is_some_and(|until| Instant::now() < until) {
        return Err(busy());
    }
    let response = client()?
        .post(API)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(serde_json::json!({ "query": query, "variables": variables }).to_string())
        .send()
        .await
        .map_err(|error| format!("AnimeThemes: {error}"))?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        let wait = pause_for(response.headers().get(reqwest::header::RETRY_AFTER).and_then(|value| value.to_str().ok()));
        *PAUSED_UNTIL.lock().unwrap_or_else(|lock| lock.into_inner()) = Some(Instant::now() + wait);
        return Err(busy());
    }
    let answer = read_json("AnimeThemes", response).await?.ok_or_else(|| "AnimeThemes answered HTTP 404".to_owned())?;
    let data = answer_data(answer)?;
    remember_links(&data);
    Ok(data)
}

// ---------------------------------------------------------------- audio links

/// Audio files seen in answers. The API can't be asked for one by its id.
static LINKS: OnceLock<Mutex<HashMap<u64, MusicStream>>> = OnceLock::new();

fn links() -> std::sync::MutexGuard<'static, HashMap<u64, MusicStream>> {
    LINKS.get_or_init(Default::default).lock().unwrap_or_else(|lock| lock.into_inner())
}

fn audio_stream(audio: &Value) -> Option<(u64, MusicStream)> {
    let id = audio.get("id").and_then(Value::as_u64).filter(|id| *id > 0)?;
    let url = https_field(audio, "link")?;
    Some((id, MusicStream { url, full_length: true, mime: text(audio, "mimetype").or_else(|| Some("audio/ogg".to_owned())) }))
}

fn collect_links(value: &Value, found: &mut Vec<(u64, MusicStream)>) {
    match value {
        Value::Object(fields) => {
            found.extend(fields.get("audio").and_then(audio_stream));
            fields.values().for_each(|field| collect_links(field, found));
        }
        Value::Array(items) => items.iter().for_each(|item| collect_links(item, found)),
        _ => {}
    }
}

fn remember_links(value: &Value) {
    let mut found = Vec::new();
    collect_links(value, &mut found);
    let mut links = links();
    if links.len() + found.len() > MAX_LINKS {
        links.clear();
    }
    links.extend(found);
}

// ---------------------------------------------------------------- mapping

/// A field of an object inside this one, such as `title.romaji`.
fn inner(value: &Value, key: &str, field: &str) -> Option<String> {
    value.get(key).and_then(|value| text(value, field))
}

fn cover(anime: &Value) -> Option<String> {
    let images = array(anime, "imagesV2");
    ["LARGE_COVER", "SMALL_COVER"].iter().find_map(|facet| {
        images
            .iter()
            .filter(|image| text(image, "facet").as_deref() == Some(*facet))
            .find_map(|image| https_field(image, "link"))
    })
}

/// The performers, in the order they are credited.
fn performers(song: &Value) -> String {
    let mut staff: Vec<_> = array(song, "staff")
        .iter()
        .filter(|credit| text(credit, "role").is_some_and(|role| role.eq_ignore_ascii_case("performance")))
        .collect();
    staff.sort_by_key(|credit| credit.get("relevance").and_then(Value::as_i64).unwrap_or(i64::MAX));
    let mut names: Vec<String> = Vec::new();
    for credit in staff {
        let name = text(credit, "alias").or_else(|| credit.get("artist").and_then(|artist| inner(artist, "name", "main")));
        if let Some(name) = name.filter(|name| !names.contains(name)) {
            names.push(name);
        }
    }
    names.join(", ")
}

/// First entry (preferring non-NSFW, non-spoiler ones) with an https audio file.
fn pick_audio(theme: &Value) -> Option<(u64, bool)> {
    let entries = array(theme, "entries");
    let audio_of = |entry: &Value| {
        let videos = entry.get("videos").map(|videos| array(videos, "nodes")).unwrap_or(&[]);
        videos.iter().find_map(|video| audio_stream(video.get("audio")?)).map(|(id, _)| id)
    };
    let clean = |entry: &&Value| flag(entry, "nsfw") != Some(true) && flag(entry, "spoiler") != Some(true);
    entries
        .iter()
        .filter(clean)
        .chain(entries.iter().filter(|entry| !clean(entry)))
        .find_map(|entry| audio_of(entry).map(|id| (id, flag(entry, "nsfw") == Some(true))))
}

fn theme_label(theme: &Value) -> Option<String> {
    text(theme, "slug").or_else(|| {
        let kind = text(theme, "type")?;
        Some(match text(theme, "sequence") {
            Some(sequence) => format!("{kind}{sequence}"),
            None => kind,
        })
    })
}

pub(super) fn map_theme(theme: &Value, anime_name: Option<&str>, artwork: Option<&str>) -> Option<MusicTrack> {
    let (audio_id, nsfw) = pick_audio(theme)?;
    let song = theme.get("song");
    let label = theme_label(theme);
    let title = song
        .and_then(|song| inner(song, "title", "romaji").or_else(|| inner(song, "title", "native")))
        .or_else(|| match (&label, anime_name) {
            (Some(label), Some(anime)) => Some(format!("{anime} {label}")),
            _ => None,
        })?;
    let artist = song.map(performers).unwrap_or_default();
    let extra = match (&label, anime_name) {
        (Some(label), Some(anime)) => Some(format!("{label} · {anime}")),
        (Some(label), None) => Some(label.clone()),
        (None, anime) => anime.map(str::to_owned),
    };
    Some(MusicTrack {
        id: format!("{SOURCE_ANIMETHEMES}:{audio_id}"),
        source: SOURCE_ANIMETHEMES.to_owned(),
        title,
        artist,
        album: None,
        artwork: artwork.map(str::to_owned),
        duration_seconds: None,
        full_length: true,
        explicit: nsfw,
        extra,
        anime: anime_name.map(str::to_owned),
        downloadable: true,
    })
}

/// All themes of one anime object, in the API's order.
pub(super) fn map_anime(anime: &Value) -> Vec<MusicTrack> {
    let name = inner(anime, "title", "romaji");
    let artwork = cover(anime);
    array(anime, "themes")
        .iter()
        .filter_map(|theme| map_theme(theme, name.as_deref(), artwork.as_deref()))
        .collect()
}

/// A theme listed on its own, carrying its anime.
fn map_standalone_theme(theme: &Value) -> Option<MusicTrack> {
    let anime = theme.get("anime");
    let name = anime.and_then(|anime| inner(anime, "title", "romaji"));
    let artwork = anime.and_then(cover);
    map_theme(theme, name.as_deref(), artwork.as_deref())
}

fn dedupe_by_id(tracks: Vec<MusicTrack>) -> Vec<MusicTrack> {
    let mut seen = HashSet::new();
    tracks.into_iter().filter(|track| seen.insert(track.id.clone())).collect()
}

/// One theme from each anime in turn, so a single long series does not fill the row.
fn round_robin(groups: Vec<Vec<MusicTrack>>, limit: usize) -> Vec<MusicTrack> {
    let mut iterators: Vec<_> = groups.into_iter().map(Vec::into_iter).collect();
    let mut tracks = Vec::new();
    let mut seen = HashSet::new();
    loop {
        let mut progressed = false;
        for iterator in &mut iterators {
            if let Some(track) = iterator.next() {
                progressed = true;
                if seen.insert(track.id.clone()) {
                    tracks.push(track);
                    if tracks.len() >= limit {
                        return tracks;
                    }
                }
            }
        }
        if !progressed {
            return tracks;
        }
    }
}

/// The `data` of one kind of search result.
fn results<'a>(value: &'a Value, kind: &str) -> &'a [Value] {
    value.get("search").and_then(|search| search.get(kind)).map(|page| array(page, "data")).unwrap_or(&[])
}

pub(super) fn map_search(value: &Value, limit: usize) -> Vec<MusicTrack> {
    let mut tracks = round_robin(results(value, "anime").iter().map(map_anime).collect(), limit);
    tracks.extend(results(value, "themes").iter().filter_map(map_standalone_theme));
    let mut tracks = dedupe_by_id(tracks);
    tracks.truncate(limit);
    tracks
}

async fn search_all(query: &str) -> Result<Value, String> {
    let anime = anime_fields();
    let document = format!(
        "query($search: String!) {{ search(search: $search, first: 6, page: 1) {{ \
            anime {{ data {{ {anime} }} }} \
            themes {{ data {{ {THEME_FIELDS} anime {{ title {{ romaji }} imagesV2 {{ facet link }} }} }} }} }} }}"
    );
    ask(&document, serde_json::json!({ "search": query })).await
}

pub(super) async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    Ok(map_search(&search_all(query).await?, limit))
}

async fn search_anime(title: &str) -> Result<Value, String> {
    let anime = anime_fields();
    let document = format!(
        "query($search: String!) {{ search(search: $search, first: 5, page: 1) {{ anime {{ data {{ {anime} }} }} }} }}"
    );
    ask(&document, serde_json::json!({ "search": title })).await
}

/// The anime whose name or synonym matches the title best, else the first.
pub(super) fn best_anime<'a>(candidates: &'a [Value], title: &str) -> Option<&'a Value> {
    let wanted = match_key(title);
    let name = |anime: &Value| inner(anime, "title", "romaji").map(|name| match_key(&name)).unwrap_or_default();
    let synonyms = |anime: &Value| {
        array(anime, "synonyms")
            .iter()
            .filter_map(|synonym| text(synonym, "text"))
            .chain(["english", "native"].iter().filter_map(|field| inner(anime, "title", field)))
            .map(|synonym| match_key(&synonym))
            .collect::<Vec<_>>()
    };
    let close = |candidate: &str| {
        !candidate.is_empty() && (candidate.starts_with(&wanted) || wanted.starts_with(candidate))
    };
    candidates
        .iter()
        .find(|anime| name(anime) == wanted)
        .or_else(|| candidates.iter().find(|anime| synonyms(anime).contains(&wanted)))
        .or_else(|| candidates.iter().find(|anime| close(&name(anime))))
        .or_else(|| candidates.first())
}

pub(super) async fn for_anime(title: &str) -> Result<Vec<MusicTrack>, String> {
    let value = search_anime(title).await?;
    Ok(best_anime(results(&value, "anime"), title).map(|anime| dedupe_by_id(map_anime(anime))).unwrap_or_default())
}

// ---------------------------------------------------------------- seasonal home row

const SEASONS: [&str; 4] = ["WINTER", "SPRING", "SUMMER", "FALL"];

/// (year, month 1-12) for a count of days since 1970-01-01 (civil calendar).
fn civil_from_days(days: i64) -> (i64, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month)
}

/// The current anime season, then the one before it.
pub(super) fn recent_seasons(days_since_epoch: i64) -> [(i64, &'static str); 2] {
    let (year, month) = civil_from_days(days_since_epoch);
    let index = ((month - 1) / 3) as usize;
    let previous = if index == 0 { (year - 1, SEASONS[3]) } else { (year, SEASONS[index - 1]) };
    [(year, SEASONS[index]), previous]
}

pub(super) fn map_anime_list(value: &Value, limit: usize) -> Vec<MusicTrack> {
    round_robin(value.get("animeConnection").map(|page| array(page, "nodes")).unwrap_or(&[]).iter().map(map_anime).collect(), limit)
}

static SEASON: Mutex<Option<(Instant, Vec<MusicTrack>)>> = Mutex::new(None);

pub(super) async fn seasonal(limit: usize) -> Result<Vec<MusicTrack>, String> {
    let saved = SEASON.lock().unwrap_or_else(|lock| lock.into_inner()).clone();
    if let Some((_, tracks)) = saved.filter(|(at, _)| at.elapsed() < SEASON_FRESH) {
        return Ok(tracks);
    }
    let tracks = fetch_seasonal(limit).await?;
    if !tracks.is_empty() {
        *SEASON.lock().unwrap_or_else(|lock| lock.into_inner()) = Some((Instant::now(), tracks.clone()));
    }
    Ok(tracks)
}

/// Themes of this season's anime, falling back to last season's while the
/// new season is still being catalogued.
async fn fetch_seasonal(limit: usize) -> Result<Vec<MusicTrack>, String> {
    let days = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| (elapsed.as_secs() / 86_400) as i64)
        .unwrap_or(0);
    let anime = anime_fields();
    let document = format!(
        "query($year: Int, $season: AnimeSeason) {{ \
            animeConnection(pagination: {{ first: 25 }}, filter: {{ year: $year, season: $season }}) {{ nodes {{ {anime} }} }} }}"
    );
    let mut tracks = Vec::new();
    for (year, season) in recent_seasons(days) {
        let answer = match ask(&document, serde_json::json!({ "year": year, "season": season })).await {
            Ok(answer) => answer,
            // This season's few themes are better than none.
            Err(_) if !tracks.is_empty() => return Ok(tracks),
            Err(error) => return Err(error),
        };
        let found = map_anime_list(&answer, limit);
        if found.len() * 2 >= limit {
            return Ok(found);
        }
        if found.len() > tracks.len() {
            tracks = found;
        }
    }
    Ok(tracks)
}

/// The audio of a saved theme among its anime's: the same song, else the same id.
pub(super) fn find_saved(tracks: &[MusicTrack], id: u64, title: Option<&str>) -> Option<u64> {
    let audio_id = |track: &MusicTrack| track.id.rsplit(':').next()?.parse::<u64>().ok();
    let wanted = title.map(match_key).filter(|key| !key.is_empty());
    let same: Vec<_> = tracks
        .iter()
        .filter(|track| wanted.as_ref().is_some_and(|wanted| match_key(&track.title) == *wanted))
        .filter_map(audio_id)
        .collect();
    same.iter()
        .find(|found| **found == id)
        .or_else(|| same.first())
        .copied()
        .or_else(|| tracks.iter().filter_map(audio_id).find(|found| *found == id))
}

/// Themes just listed are known by id. One kept from an earlier day (a liked
/// song, say) is looked up again through its anime, or its own title.
pub(super) async fn stream(id: u64, title: Option<&str>, anime: Option<&str>) -> Result<MusicStream, String> {
    let known = links().get(&id).cloned();
    if let Some(stream) = known {
        return Ok(stream);
    }
    let gone = || "This anime theme is no longer available".to_owned();
    let named = |value: Option<&str>| value.map(str::trim).filter(|value| !value.is_empty() && value.chars().count() <= 200).map(str::to_owned);
    let value = match (named(anime), named(title)) {
        (Some(anime), _) => search_anime(&anime).await?,
        (None, Some(title)) => search_all(&title).await?,
        (None, None) => return Err(gone()),
    };
    let tracks: Vec<_> = results(&value, "anime")
        .iter()
        .flat_map(map_anime)
        .chain(results(&value, "themes").iter().filter_map(map_standalone_theme))
        .collect();
    let links = links();
    links.get(&id).or_else(|| links.get(&find_saved(&tracks, id, title)?)).cloned().ok_or_else(gone)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry(id: u64, link: &str, nsfw: bool) -> Value {
        json!({"nsfw": nsfw, "spoiler": false, "videos": {"nodes": [{"audio": {"id": id, "link": link, "mimetype": "audio/ogg"}}]}})
    }

    fn credit(relevance: u64, role: &str, name: &str) -> Value {
        json!({"relevance": relevance, "role": role, "alias": null, "artist": {"name": {"main": name}}})
    }

    fn naruto() -> Value {
        json!({
            "title": {"romaji": "Naruto", "english": "Naruto", "native": "ナルト"},
            "synonyms": [{"text": "NARUTO -ナルト-"}],
            "imagesV2": [
                {"facet": "SMALL_COVER", "link": "https://images.example/small.avif"},
                {"facet": "LARGE_COVER", "link": "https://images.example/large.png"}
            ],
            "themes": [
                {"type": "OP", "sequence": 1, "slug": "OP1",
                 "song": {"title": {"romaji": "R★O★C★K★S"}, "staff": [credit(1, "Performance", "Hound Dog")]},
                 "entries": [entry(4211, "https://a.animethemes.moe/Naruto-OP1.ogg", false)]},
                {"type": "ED", "sequence": 1,
                 "song": {"title": {"romaji": "Wind"}, "staff": [
                    credit(3, "Performance", "Guest"), credit(2, "Lyrics", "Writer"), credit(1, "Performance", "Akeboshi")]},
                 "entries": [
                    entry(4300, "https://a.animethemes.moe/nsfw.ogg", true),
                    entry(4301, "https://a.animethemes.moe/Naruto-ED1.ogg", false)]},
                {"type": "OP", "sequence": 2, "song": {"title": {"romaji": "No audio"}}, "entries": [{"videos": {"nodes": [{"audio": null}]}}]},
                {"type": "OP", "sequence": 3, "song": {"title": {"romaji": "Insecure"}},
                 "entries": [entry(9, "http://a.animethemes.moe/x.ogg", false)]},
                {"type": "IN", "song": null, "entries": [entry(4400, "https://a.animethemes.moe/in.ogg", false)]}
            ]
        })
    }

    #[test]
    fn maps_anime_themes() {
        let tracks = map_anime(&naruto());
        let ids: Vec<_> = tracks.iter().map(|track| track.id.as_str()).collect();
        assert_eq!(ids, ["animethemes:4211", "animethemes:4301", "animethemes:4400"]);
        let op = &tracks[0];
        assert_eq!(op.title, "R★O★C★K★S");
        assert_eq!(op.artist, "Hound Dog");
        assert_eq!(op.extra.as_deref(), Some("OP1 · Naruto"));
        assert_eq!(op.anime.as_deref(), Some("Naruto"));
        assert_eq!(op.artwork.as_deref(), Some("https://images.example/large.png"));
        assert!(op.full_length);
        assert!(!op.explicit);
        assert_eq!(tracks[1].artist, "Akeboshi, Guest");
        assert_eq!(tracks[1].extra.as_deref(), Some("ED1 · Naruto"));
        assert_eq!(tracks[2].title, "Naruto IN");
        assert!(map_anime(&json!({"title": {"romaji": "Empty"}, "themes": "bad"})).is_empty());
    }

    #[test]
    fn maps_search_results_with_standalone_themes() {
        let value = json!({"search": {
            "anime": {"data": [naruto()]},
            "themes": {"data": [
                {"slug": "OP1", "song": {"title": {"romaji": "R★O★C★K★S"}}, "anime": {"title": {"romaji": "Naruto"}},
                 "entries": [entry(4211, "https://a.animethemes.moe/Naruto-OP1.ogg", false)]},
                {"slug": "OP16", "song": {"title": {"romaji": "Silhouette"}, "staff": [credit(1, "Performance", "KANA-BOON")]},
                 "anime": {"title": {"romaji": "Naruto Shippuden"}, "imagesV2": [{"facet": "LARGE_COVER", "link": "https://images.example/s.png"}]},
                 "entries": [entry(7000, "https://a.animethemes.moe/S-OP16.ogg", false)]}
            ]}
        }});
        let tracks = map_search(&value, 12);
        assert_eq!(tracks.len(), 4);
        assert_eq!(tracks[3].extra.as_deref(), Some("OP16 · Naruto Shippuden"));
        assert_eq!(tracks[3].artwork.as_deref(), Some("https://images.example/s.png"));
        assert_eq!(map_search(&value, 2).len(), 2);
        assert!(map_search(&json!({}), 5).is_empty());
    }

    #[test]
    fn picks_best_anime_match() {
        let candidates = vec![
            json!({"title": {"romaji": "Naruto Shippuden"}}),
            json!({"title": {"romaji": "Boruto"}, "synonyms": [{"text": "Naruto"}]}),
            json!({"title": {"romaji": "Naruto"}}),
            json!({"title": {"romaji": "Shingeki no Kyojin", "english": "Attack on Titan"}}),
        ];
        assert_eq!(inner(best_anime(&candidates, "naruto").unwrap(), "title", "romaji").as_deref(), Some("Naruto"));
        assert_eq!(inner(best_anime(&candidates[..2], "naruto").unwrap(), "title", "romaji").as_deref(), Some("Boruto"));
        assert_eq!(inner(best_anime(&candidates, "Naruto: Shippuden").unwrap(), "title", "romaji").as_deref(), Some("Naruto Shippuden"));
        assert_eq!(inner(best_anime(&candidates, "Something else").unwrap(), "title", "romaji").as_deref(), Some("Naruto Shippuden"));
        assert_eq!(inner(best_anime(&candidates, "Attack on Titan").unwrap(), "title", "romaji").as_deref(), Some("Shingeki no Kyojin"));
        assert!(best_anime(&[], "x").is_none());
    }

    #[test]
    fn round_robin_interleaves_anime() {
        let list = json!({"animeConnection": {"nodes": [naruto(), {"title": {"romaji": "Other"}, "themes": [
            {"slug": "OP1", "song": {"title": {"romaji": "Other OP"}}, "entries": [entry(1, "https://a.animethemes.moe/o.ogg", false)]}
        ]}]}});
        let ids: Vec<_> = map_anime_list(&list, 3).into_iter().map(|track| track.id).collect();
        assert_eq!(ids, ["animethemes:4211", "animethemes:1", "animethemes:4301"]);
    }

    #[test]
    fn computes_recent_seasons() {
        // 2026-12-15 is day 20_802 since the epoch.
        assert_eq!(civil_from_days(20_802), (2026, 12));
        assert_eq!(recent_seasons(20_802), [(2026, "FALL"), (2026, "SUMMER")]);
        // 2027-01-10
        assert_eq!(recent_seasons(20_828), [(2027, "WINTER"), (2026, "FALL")]);
        assert_eq!(civil_from_days(0), (1970, 1));
    }

    #[test]
    fn collects_playable_audio_links() {
        let mut found = Vec::new();
        collect_links(&json!({"search": {"anime": {"data": [naruto()]}}}), &mut found);
        let mut ids: Vec<_> = found.iter().map(|(id, _)| *id).collect();
        ids.sort_unstable();
        // The one without https is left out.
        assert_eq!(ids, [4211, 4300, 4301, 4400]);
        let (_, stream) = found.iter().find(|(id, _)| *id == 4211).unwrap();
        assert_eq!(stream.url, "https://a.animethemes.moe/Naruto-OP1.ogg");
        assert_eq!(stream.mime.as_deref(), Some("audio/ogg"));
    }

    #[test]
    fn finds_saved_themes_again() {
        let tracks = map_anime(&naruto());
        assert_eq!(find_saved(&tracks, 4301, Some("Wind")), Some(4301));
        // The file was replaced: same song, new id.
        assert_eq!(find_saved(&tracks, 12, Some("wind")), Some(4301));
        assert_eq!(find_saved(&tracks, 4211, None), Some(4211));
        assert_eq!(find_saved(&tracks, 12, Some("Another song")), None);
    }

    #[test]
    fn reads_answers_and_errors() {
        assert_eq!(answer_data(json!({"data": {"a": 1}})).unwrap()["a"], 1);
        let error = answer_data(json!({"data": null, "errors": [{"message": "Query is too complex."}]})).unwrap_err();
        assert!(error.contains("too complex"));
        assert!(answer_data(json!({})).is_err());
    }

    #[test]
    fn waits_as_long_as_asked() {
        assert_eq!(pause_for(Some("30")), Duration::from_secs(30));
        assert_eq!(pause_for(Some("0")), Duration::from_secs(1));
        assert_eq!(pause_for(Some("999999")), MAX_PAUSE);
        assert_eq!(pause_for(Some("soon")), DEFAULT_PAUSE);
        assert_eq!(pause_for(None), DEFAULT_PAUSE);
    }

    /// The season, then a saved theme whose link isn't known; run with --ignored.
    #[tokio::test]
    #[ignore = "hits the live API"]
    async fn live_season_and_saved_theme() {
        let season = seasonal(20).await.unwrap();
        println!("season: {} themes, first {:?}", season.len(), season.first());
        assert!(!season.is_empty());
        links().clear();
        let stream = stream(388, Some("Haruka Kanata"), Some("Naruto")).await.unwrap();
        println!("saved: {stream:?}");
        assert!(stream.url.ends_with(".ogg"));
    }
}
