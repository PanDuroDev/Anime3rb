//! AnimeThemes API: full anime openings and endings (audio is Ogg Vorbis).

use super::*;

const API: &str = "https://api.animethemes.moe";
const ANIME_INCLUDE: &str = "animethemes.song.artists,animethemes.animethemeentries.videos.audio,images";
const SEARCH_ANIME_INCLUDE: &str =
    "animethemes.song.artists,animethemes.animethemeentries.videos.audio,images,animesynonyms";
const THEME_INCLUDE: &str = "anime.images,song.artists,animethemeentries.videos.audio";

fn cover(anime: &Value) -> Option<String> {
    let images = array(anime, "images");
    ["Large Cover", "Small Cover"]
        .iter()
        .find_map(|facet| {
            images
                .iter()
                .filter(|image| text(image, "facet").as_deref() == Some(*facet))
                .find_map(|image| https_field(image, "link"))
        })
        .or_else(|| images.iter().find_map(|image| https_field(image, "link")))
}

/// First entry (preferring non-NSFW, non-spoiler ones) with an https audio file.
fn pick_audio(theme: &Value) -> Option<(u64, String, bool)> {
    let entries = array(theme, "animethemeentries");
    let audio_of = |entry: &Value| {
        array(entry, "videos").iter().find_map(|video| {
            let audio = video.get("audio")?;
            let id = audio.get("id").and_then(Value::as_u64).filter(|id| *id > 0)?;
            Some((id, https_field(audio, "link")?))
        })
    };
    let clean = |entry: &&Value| flag(entry, "nsfw") != Some(true) && flag(entry, "spoiler") != Some(true);
    entries
        .iter()
        .filter(clean)
        .chain(entries.iter().filter(|entry| !clean(entry)))
        .find_map(|entry| audio_of(entry).map(|(id, link)| (id, link, flag(entry, "nsfw") == Some(true))))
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
    let (audio_id, _link, nsfw) = pick_audio(theme)?;
    let song = theme.get("song");
    let label = theme_label(theme);
    let title = song
        .and_then(|song| text(song, "title"))
        .or_else(|| match (&label, anime_name) {
            (Some(label), Some(anime)) => Some(format!("{anime} {label}")),
            _ => None,
        })?;
    let artist = song
        .map(|song| {
            array(song, "artists")
                .iter()
                .filter_map(|artist| text(artist, "name"))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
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
    })
}

/// All themes of one anime object, in the API's order.
pub(super) fn map_anime(anime: &Value) -> Vec<MusicTrack> {
    let name = text(anime, "name");
    let artwork = cover(anime);
    array(anime, "animethemes")
        .iter()
        .filter_map(|theme| map_theme(theme, name.as_deref(), artwork.as_deref()))
        .collect()
}

/// A theme listed on its own, carrying its anime.
fn map_standalone_theme(theme: &Value) -> Option<MusicTrack> {
    let anime = theme.get("anime");
    let name = anime.and_then(|anime| text(anime, "name"));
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

pub(super) fn map_search(value: &Value, limit: usize) -> Vec<MusicTrack> {
    let search = value.get("search").unwrap_or(&Value::Null);
    let mut tracks = round_robin(array(search, "anime").iter().map(map_anime).collect(), limit);
    tracks.extend(array(search, "animethemes").iter().filter_map(map_standalone_theme));
    let mut tracks = dedupe_by_id(tracks);
    tracks.truncate(limit);
    tracks
}

pub(super) async fn search(query: &str, limit: usize) -> Result<Vec<MusicTrack>, String> {
    let url = build_url(
        API,
        "/search",
        &[
            ("q", query),
            ("fields[search]", "anime,animethemes"),
            ("include[anime]", ANIME_INCLUDE),
            ("include[animetheme]", THEME_INCLUDE),
            ("page[limit]", "6"),
        ],
    )?;
    Ok(map_search(&get_json(url).await?, limit))
}

/// The anime whose name or synonym matches the title best, else the first.
pub(super) fn best_anime<'a>(candidates: &'a [Value], title: &str) -> Option<&'a Value> {
    let wanted = match_key(title);
    let name = |anime: &Value| text(anime, "name").map(|name| match_key(&name)).unwrap_or_default();
    let synonyms = |anime: &Value| {
        array(anime, "animesynonyms")
            .iter()
            .filter_map(|synonym| text(synonym, "text"))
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
    let url = build_url(
        API,
        "/search",
        &[
            ("q", title),
            ("fields[search]", "anime"),
            ("include[anime]", SEARCH_ANIME_INCLUDE),
            ("page[limit]", "5"),
        ],
    )?;
    let value = get_json(url).await?;
    let candidates = value.get("search").map(|search| array(search, "anime")).unwrap_or(&[]);
    Ok(best_anime(candidates, title).map(|anime| dedupe_by_id(map_anime(anime))).unwrap_or_default())
}

// ---------------------------------------------------------------- seasonal home row

const SEASONS: [&str; 4] = ["Winter", "Spring", "Summer", "Fall"];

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
    round_robin(array(value, "anime").iter().map(map_anime).collect(), limit)
}

/// Themes of this season's anime, falling back to last season's while the
/// new season is still being catalogued.
pub(super) async fn seasonal(limit: usize) -> Result<Vec<MusicTrack>, String> {
    let days = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| (elapsed.as_secs() / 86_400) as i64)
        .unwrap_or(0);
    let mut tracks = Vec::new();
    for (year, season) in recent_seasons(days) {
        let url = build_url(
            API,
            "/anime",
            &[
                ("filter[year]", &year.to_string()),
                ("filter[season]", season),
                ("include", ANIME_INCLUDE),
                ("page[size]", "25"),
            ],
        )?;
        let answer = match get_json(url).await {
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

pub(super) fn map_stream(value: &Value) -> Result<MusicStream, String> {
    let audio = value.get("audio").ok_or_else(|| "AnimeThemes returned no audio".to_owned())?;
    let url = https_field(audio, "link").ok_or_else(|| "AnimeThemes did not return a secure audio URL".to_owned())?;
    let mime = text(audio, "mimetype").or_else(|| url.to_ascii_lowercase().split('?').next().filter(|path| path.ends_with(".ogg")).map(|_| "audio/ogg".to_owned()));
    Ok(MusicStream { url, full_length: true, mime })
}

pub(super) async fn stream(id: u64) -> Result<MusicStream, String> {
    let url = build_url(API, &format!("/audio/{id}"), &[])?;
    let value = get_json_or_404(url).await?.ok_or_else(|| "This anime theme is no longer available".to_owned())?;
    map_stream(&value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn naruto() -> Value {
        json!({
            "id": 1, "name": "Naruto", "slug": "naruto",
            "animesynonyms": [{"text": "ナルト"}],
            "images": [
                {"facet": "Small Cover", "link": "https://v.animethemes.moe/small.jpg"},
                {"facet": "Large Cover", "link": "https://v.animethemes.moe/large.jpg"}
            ],
            "animethemes": [
                {"id": 10, "type": "OP", "sequence": 1, "slug": "OP1",
                 "song": {"title": "R★O★C★K★S", "artists": [{"name": "Hound Dog"}]},
                 "animethemeentries": [
                    {"version": 1, "nsfw": false, "spoiler": false,
                     "videos": [{"id": 5, "audio": {"id": 4211, "link": "https://a.animethemes.moe/Naruto-OP1.ogg"}}]}
                 ]},
                {"id": 11, "type": "ED", "sequence": 1,
                 "song": {"title": "Wind", "artists": [{"name": "Akeboshi"}, {"name": "Guest"}]},
                 "animethemeentries": [
                    {"nsfw": true, "videos": [{"audio": {"id": 4300, "link": "https://a.animethemes.moe/nsfw.ogg"}}]},
                    {"nsfw": false, "videos": [{"audio": {"id": 4301, "link": "https://a.animethemes.moe/Naruto-ED1.ogg"}}]}
                 ]},
                {"id": 12, "type": "OP", "sequence": 2, "song": {"title": "No audio"}, "animethemeentries": [{"videos": [{"audio": null}]}]},
                {"id": 13, "type": "OP", "sequence": 3, "song": {"title": "Insecure"},
                 "animethemeentries": [{"videos": [{"audio": {"id": 9, "link": "http://a.animethemes.moe/x.ogg"}}]}]},
                {"id": 14, "type": "IN", "song": null,
                 "animethemeentries": [{"videos": [{"audio": {"id": 4400, "link": "https://a.animethemes.moe/in.ogg"}}]}]}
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
        assert_eq!(op.artwork.as_deref(), Some("https://v.animethemes.moe/large.jpg"));
        assert!(op.full_length);
        assert!(!op.explicit);
        assert_eq!(tracks[1].artist, "Akeboshi, Guest");
        assert_eq!(tracks[1].extra.as_deref(), Some("ED1 · Naruto"));
        assert_eq!(tracks[2].title, "Naruto IN");
        assert!(map_anime(&json!({"name": "Empty", "animethemes": "bad"})).is_empty());
    }

    #[test]
    fn maps_search_results_with_standalone_themes() {
        let value = json!({"search": {
            "anime": [naruto()],
            "animethemes": [
                {"slug": "OP1", "song": {"title": "R★O★C★K★S"}, "anime": {"name": "Naruto"},
                 "animethemeentries": [{"videos": [{"audio": {"id": 4211, "link": "https://a.animethemes.moe/Naruto-OP1.ogg"}}]}]},
                {"slug": "OP16", "song": {"title": "Silhouette", "artists": [{"name": "KANA-BOON"}]},
                 "anime": {"name": "Naruto Shippuden", "images": [{"facet": "Large Cover", "link": "https://v.animethemes.moe/s.jpg"}]},
                 "animethemeentries": [{"videos": [{"audio": {"id": 7000, "link": "https://a.animethemes.moe/S-OP16.ogg"}}]}]}
            ]
        }});
        let tracks = map_search(&value, 12);
        assert_eq!(tracks.len(), 4);
        assert_eq!(tracks[3].extra.as_deref(), Some("OP16 · Naruto Shippuden"));
        assert_eq!(tracks[3].artwork.as_deref(), Some("https://v.animethemes.moe/s.jpg"));
        assert_eq!(map_search(&value, 2).len(), 2);
        assert!(map_search(&json!({}), 5).is_empty());
    }

    #[test]
    fn picks_best_anime_match() {
        let candidates = vec![
            json!({"name": "Naruto Shippuden"}),
            json!({"name": "Boruto", "animesynonyms": [{"text": "Naruto"}]}),
            json!({"name": "Naruto"}),
        ];
        assert_eq!(text(best_anime(&candidates, "naruto").unwrap(), "name").as_deref(), Some("Naruto"));
        assert_eq!(text(best_anime(&candidates[..2], "naruto").unwrap(), "name").as_deref(), Some("Boruto"));
        assert_eq!(text(best_anime(&candidates, "Naruto: Shippuden").unwrap(), "name").as_deref(), Some("Naruto Shippuden"));
        assert_eq!(text(best_anime(&candidates, "Something else").unwrap(), "name").as_deref(), Some("Naruto Shippuden"));
        assert!(best_anime(&[], "x").is_none());
    }

    #[test]
    fn round_robin_interleaves_anime() {
        let list = json!({"anime": [naruto(), {"name": "Other", "animethemes": [
            {"slug": "OP1", "song": {"title": "Other OP"},
             "animethemeentries": [{"videos": [{"audio": {"id": 1, "link": "https://a.animethemes.moe/o.ogg"}}]}]}
        ]}]});
        let ids: Vec<_> = map_anime_list(&list, 3).into_iter().map(|track| track.id).collect();
        assert_eq!(ids, ["animethemes:4211", "animethemes:1", "animethemes:4301"]);
    }

    #[test]
    fn computes_recent_seasons() {
        // 2026-12-15 is day 20_802 since the epoch.
        assert_eq!(civil_from_days(20_802), (2026, 12));
        assert_eq!(recent_seasons(20_802), [(2026, "Fall"), (2026, "Summer")]);
        // 2027-01-10
        assert_eq!(recent_seasons(20_828), [(2027, "Winter"), (2026, "Fall")]);
        assert_eq!(civil_from_days(0), (1970, 1));
    }

    #[test]
    fn maps_stream() {
        let stream = map_stream(&json!({"audio": {"id": 4211, "link": "https://a.animethemes.moe/Naruto-OP1.ogg"}})).unwrap();
        assert_eq!(stream.url, "https://a.animethemes.moe/Naruto-OP1.ogg");
        assert_eq!(stream.mime.as_deref(), Some("audio/ogg"));
        assert!(map_stream(&json!({"audio": {"link": "http://a.animethemes.moe/x.ogg"}})).is_err());
        assert!(map_stream(&json!({"message": "Not Found"})).is_err());
    }
}
