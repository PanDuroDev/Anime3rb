//! Dailymotion provider: series their owners publish whole on Dailymotion.
//!
//! As with YouTube (`youtube.rs`), this is not a search of all of Dailymotion
//! but the list in [`SERIES`]: playlists of full, numbered episodes on the
//! channel of the series, its distributor or its producer, checked by hand
//! (December 2026). Re-uploads are left out.
//!
//! - Home, Browse and Search read the list, so they cost nothing.
//! - Episodes come from Dailymotion's public API when a title is opened.
//! - Playback is Dailymotion's own page of the episode, under the player on
//!   Windows and in a window of its own elsewhere (`episode_page.rs`): Dailymotion lets only its paying customers embed its
//!   player, and refuses to show the page in a frame. No stream is taken out of
//!   it, so there are no downloads.
//!
//! A work is `https://www.dailymotion.com/playlist/<PLAYLIST>` and an episode
//! `https://www.dailymotion.com/video/<VIDEO>?playlist=<PLAYLIST>`. A series
//! with a playlist per season goes by its first one.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_DAILYMOTION_PROVIDER=0`
//! hides it.

use super::youtube::{episode_number, number_episodes};
use crate::music::playlist::PlaylistVideo;
use crate::providers::site::Site;
use crate::providers::{
    AdapterFuture, Capabilities, MediaKind, MediaWork, PlaybackItem, PlaybackOffer,
    ProviderAdapter, ProviderEntry,
};
use crate::scrape::parsing::sources::{PlaybackTarget, Source};
use crate::scrape::search_query::title_has_words;
use crate::scrape::{
    Anime, BrowseFilterOption, BrowseFilterOptions, BrowseResult, Card, Episode, EpisodeData, Home,
    Rail, Season,
};
use regex::Regex;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub const DAILYMOTION_PROVIDER_ID: &str = "dailymotion";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_DAILYMOTION_PROVIDER";
const PAGES: &str = "www.dailymotion.com";

const SITE: Site = Site {
    id: DAILYMOTION_PROVIDER_ID,
    name: "Dailymotion",
    hosts: &[PAGES, "api.dailymotion.com"],
    image_hosts: &["s1.dmcdn.net", "s2.dmcdn.net", "image.tmdb.org"],
    max_page_bytes: 2 * 1024 * 1024,
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Group {
    Turkish,
    Classic,
    Egyptian,
}
use Group::{Classic, Egyptian, Turkish};

/// Browse value and label, in Home's order.
const GROUPS: [(Group, &str, &str); 3] = [
    (Turkish, "turkish", "Turkish series"),
    (Classic, "turkish-classics", "Older Turkish series"),
    (Egyptian, "egyptian", "Egyptian series"),
];

struct Series {
    group: Group,
    title: &'static str,
    /// The original name; empty when it adds nothing.
    latin: &'static str,
    /// The Dailymotion account that publishes it.
    channel: &'static str,
    /// `tmdb:<image>`, or `dm:<thumbnail>` for a series TMDB has no poster of.
    poster: &'static str,
    /// One per season. The first one names the series and never changes.
    playlists: &'static [&'static str],
}

#[rustfmt::skip]
const SERIES: &[Series] = &[
    Series { group: Turkish, title: "أسميتها فريحة", latin: "Adını Feriha Koydum", channel: "turkishseriesarabic1", poster: "tmdb:vrUjxYcx0DVUJeDj4iMleTVrSTa", playlists: &["x7u54t"] },
    Series { group: Turkish, title: "امرأة", latin: "Kadın", channel: "imraa", poster: "tmdb:z4eY2vftw6yKjfSTd5Z9ky89x36", playlists: &["x7rmy2"] },
    Series { group: Turkish, title: "السد", latin: "Baraj", channel: "barajarabic", poster: "tmdb:uNGRBy4USxymH2XBp8szjPLZEBw", playlists: &["x7u60w"] },
    Series { group: Turkish, title: "البحر الأسود", latin: "Sen Anlat Karadeniz", channel: "senanlatkaradenizarabic", poster: "tmdb:14NZ7n6PNtEBgbHCKjYsFltzs2Z", playlists: &["x6lr5u"] },
    Series { group: Turkish, title: "ابنتي", latin: "Kızım", channel: "ibnati", poster: "tmdb:8YfCSLOOQ8Me6y5CnTQfNsdz0ax", playlists: &["x7vdrd"] },
    Series { group: Turkish, title: "اليتيمة", latin: "Eve Düşen Yıldırım", channel: "al-yatima", poster: "tmdb:hFsqEyxoZFy9nFKj9TuY9fjweDm", playlists: &["x7r7kf"] },
    Series { group: Turkish, title: "حكايتنا", latin: "Bizim Hikaye", channel: "turkishseriesarabic1", poster: "tmdb:wBIJQ5D2cKuFggEeljt9zSYAWd4", playlists: &["x9esta"] },
    Series { group: Turkish, title: "أنت اطرق بابي", latin: "Sen Çal Kapımı", channel: "turkishseriesarabic1", poster: "tmdb:bE71f9A3eztjcd5JT3MmHB8MbzA", playlists: &["x83ntq"] },
    Series { group: Turkish, title: "الطبيب المعجزة", latin: "Mucize Doktor", channel: "turkishseriesarabic1", poster: "tmdb:29ifz2K8kqZD6eb2sTKBP9Hlc3N", playlists: &["x8wgd6"] },
    Series { group: Turkish, title: "حب بلا حدود", latin: "Hudutsuz Sevda", channel: "turkishseriesarabic1", poster: "tmdb:1BQSLOIvjnBzrxkXjX9R0JfHTWI", playlists: &["xbstfu"] },
    Series { group: Turkish, title: "أسرار البيوت", latin: "Kirli Sepeti", channel: "turkishseriesarabic1", poster: "tmdb:cVK1sscKqH9mg5UxIlPqM8XoNcN", playlists: &["xbclue"] },
    Series { group: Turkish, title: "الطيبة", latin: "İyilik", channel: "turkishseriesarabic1", poster: "tmdb:iCFFcUSqI4VHMoa50K25X2UEXxV", playlists: &["xck86q"] },
    Series { group: Turkish, title: "أسرار الزواج", latin: "Evlilik Hakkında Her Şey", channel: "turkishseriesarabic1", poster: "tmdb:aZKFuIepQQ9Fh2wHAYEItPy6Up3", playlists: &["x7yss5"] },
    Series { group: Turkish, title: "غول جمال", latin: "Gülcemal", channel: "turkishseriesarabic1", poster: "tmdb:lo4FW4fiXfdjfR64Ucd841EIulR", playlists: &["x81wzx"] },
    Series { group: Turkish, title: "زواج مصلحة", latin: "İlişki Durumu: Karışık", channel: "turkishseriesarabic1", poster: "tmdb:rwBXalpW91Zw1ZUqRdL6HMsaMEW", playlists: &["x8gydu"] },
    Series { group: Turkish, title: "بير بيري ماسالي", latin: "Bir Peri Masalı", channel: "turkishseriesarabic1", poster: "tmdb:nI53lWUKD94vPojxPSyHWubONrY", playlists: &["x8gydo"] },
    Series { group: Turkish, title: "حكاية حب", latin: "Bir Aşk Hikayesi", channel: "turkishseriesarabic1", poster: "tmdb:pagzF0oCMESkmE3P638jxCPaLjr", playlists: &["x9u642"] },
    Series { group: Turkish, title: "مرحبا بالحياة", latin: "Merhaba Hayat", channel: "turkishseriesarabic1", poster: "tmdb:yKLrxnG0N0R1CHo3kE2UTEGkNBm", playlists: &["x9bjis"] },
    Series { group: Turkish, title: "عائلة كاراداغ", latin: "Karadağlar", channel: "turkishseriesarabic1", poster: "tmdb:9DyHnI9k3THet6GqxcvTj2Ks3HF", playlists: &["xac3as"] },
    Series { group: Classic, title: "نبض الحياة", latin: "Doktorlar", channel: "turkishseriesarabic1", poster: "tmdb:6m1I8jfQYmLAwYBC9sHzzoSyFwS", playlists: &["x8gyec"] },
    Series { group: Classic, title: "ويبقى الحب", latin: "Binbir Gece", channel: "arabicseriess", poster: "tmdb:wuR4f0T3NgUxrD7H9KSExJjI5wk", playlists: &["x70wyj"] },
    Series { group: Classic, title: "عشق وجزاء", latin: "Aşk ve Ceza", channel: "arabicseriess", poster: "tmdb:9bGPgAlTFdnXqahcm9NSTcKkuNg", playlists: &["x70wyr"] },
    Series { group: Classic, title: "قلوب منسية", latin: "", channel: "mslslqlwbmnsyh", poster: "dm:Szxdl1gwHhV4tUBj8/x720", playlists: &["x73zb9"] },
    Series { group: Classic, title: "عليا", latin: "Aliye", channel: "arabicseriess", poster: "tmdb:87ecuPPTU6l8SIU5n9TDl0Fl5q5", playlists: &["x70wyq"] },
    Series { group: Classic, title: "موسم المطر", latin: "Yağmur Zamanı", channel: "arabicseriess", poster: "tmdb:oQpXvcIHaAHOs2a98Ks8bXaIkn1", playlists: &["x70wyh"] },
    Series { group: Classic, title: "السارقة", latin: "Hırsız Polis", channel: "arabicseriess", poster: "tmdb:ngDHN09OUYt9b1wY5tS2hvOaIrd", playlists: &["x70wyg"] },
    Series { group: Classic, title: "البازار", latin: "", channel: "arabicseriess", poster: "dm:SmxKW1epAJ5s-ur8K/x720", playlists: &["x70wym"] },
    Series { group: Classic, title: "تتار رمضان", latin: "Tatar Ramazan", channel: "tatarramazanarabic", poster: "tmdb:bp8VpKzch1L1qX98lucrFCiBNIo", playlists: &["xbfnvw"] },
    Series { group: Egyptian, title: "ريا وسكينة", latin: "", channel: "EMPCegypt", poster: "dm:TgwT81ep790CUvGDR/x720", playlists: &["x7ex8h"] },
    Series { group: Egyptian, title: "أسمهان", latin: "", channel: "EMPCegypt", poster: "tmdb:iY1btWGw4jg7dCIULw8HjD6v9yi", playlists: &["x8n298"] },
    Series { group: Egyptian, title: "حضرة المتهم أبي", latin: "", channel: "EMPCegypt", poster: "tmdb:7AJH35Z4SFvcxAEiLTbIJpXO3cv", playlists: &["x7glc0"] },
    Series { group: Egyptian, title: "الليل وآخره", latin: "", channel: "EMPCegypt", poster: "tmdb:89K9diaVTjOUBzSkB5YwKVN3vc8", playlists: &["x7y8kr"] },
    Series { group: Egyptian, title: "سكة الهلالي", latin: "", channel: "EMPCegypt", poster: "tmdb:kKsftrRVnmuN1pSMv4FgoDz8SdT", playlists: &["x7y8pi"] },
    Series { group: Egyptian, title: "أولاد الشوارع", latin: "", channel: "EMPCegypt", poster: "tmdb:y5r0f1nwZR0myOJCbQvUeTHGEbn", playlists: &["x7gk17"] },
    Series { group: Egyptian, title: "غريب الدار", latin: "", channel: "EMPCegypt", poster: "tmdb:dL1NKHYQM70ZPxCwFo7cFKdSH92", playlists: &["x7hmdt"] },
    Series { group: Egyptian, title: "فرح ليلى", latin: "", channel: "EMPCegypt", poster: "tmdb:gPP6iSC3RD5D7wYXpYqimPoj9Fg", playlists: &["x7dwc7"] },
    Series { group: Egyptian, title: "بنت بنوت", latin: "", channel: "EMPCegypt", poster: "tmdb:9alTHAdV4CfTeoTiNMkh9Hy00Bv", playlists: &["x7dwc6"] },
    Series { group: Egyptian, title: "رجل الأقدار", latin: "", channel: "EMPCegypt", poster: "tmdb:sgOP9osfVPejZuzgsA6qL2OJGGF", playlists: &["x7fw5m"] },
    Series { group: Egyptian, title: "مبروك جالك قلق", latin: "", channel: "EMPCegypt", poster: "tmdb:5Kmh0qImQcigxGZ1nDi54Njys8L", playlists: &["x7glbc"] },
    Series { group: Egyptian, title: "نص أنا نص هو", latin: "", channel: "EMPCegypt", poster: "tmdb:tjkfYofbCM5KOqK4PlczsqbPQhJ", playlists: &["x7cpxo"] },
    Series { group: Egyptian, title: "حكايات زوج معاصر", latin: "", channel: "EMPCegypt", poster: "tmdb:3oud3xB1jTG1dkCqjdEEwahha8o", playlists: &["x7cozx"] },
    Series { group: Egyptian, title: "قلبي يناديك", latin: "", channel: "EMPCegypt", poster: "dm:WswV41g4B-UfW6xOd/x720", playlists: &["x8mfmy"] },
    Series { group: Egyptian, title: "أهل الرحمة", latin: "", channel: "EMPCegypt", poster: "dm:WtbyS1epNO9Lb9KcD/x720", playlists: &["x7kpzf"] },
    Series { group: Egyptian, title: "المرسى والبحار", latin: "", channel: "EMPCegypt", poster: "dm:TaqyS1gwfhrvCmAE0/x720", playlists: &["x7dwc4"] },
    Series { group: Egyptian, title: "جمهورية زفتى", latin: "", channel: "sonocairodrama", poster: "tmdb:kl3N8m8LDuJpKC4tIjSmGljCUGM", playlists: &["x3ju9a"] },
    Series { group: Egyptian, title: "محمد رسول الله", latin: "", channel: "sonocairodrama", poster: "tmdb:l2Yn2JrMGZIyTv2iTaaJWHkE06q", playlists: &["x3jsjk", "x3jsjn"] },
];

/// Playlist and video ids are written alike: `x7u60w`, `x8k77uc`.
pub(crate) fn valid_id(value: &str) -> bool {
    (5..=12).contains(&value.len())
        && value.starts_with('x')
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

/// The page of a video, and nothing else of the site.
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) fn video_page(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value).ok()?;
    let listed = SITE.owns(&url)
        && url.host_str() == Some(PAGES)
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path().strip_prefix("/video/").is_some_and(valid_id);
    listed.then_some(url)
}

impl Series {
    fn list(&self) -> &'static str {
        self.playlists[0]
    }

    fn name(&self) -> String {
        if self.latin.is_empty() {
            self.title.to_owned()
        } else {
            format!("{} ({})", self.title, self.latin)
        }
    }

    fn url(&self) -> String {
        format!("https://{PAGES}/playlist/{}", self.list())
    }

    fn work_id(&self) -> String {
        format!("{DAILYMOTION_PROVIDER_ID}:{}", self.list())
    }

    fn image(&self) -> String {
        match self.poster.split_once(':') {
            Some(("tmdb", image)) => format!("https://image.tmdb.org/t/p/w500/{image}.jpg"),
            Some((_, image)) => format!("https://s2.dmcdn.net/v/{image}"),
            None => String::new(),
        }
    }

    fn card(&self) -> Card {
        Card {
            name: self.name(),
            url: self.url(),
            image: self.image(),
            episode: None,
        }
    }

    fn work(&self) -> MediaWork {
        MediaWork {
            id: self.work_id(),
            provider: DAILYMOTION_PROVIDER_ID.to_owned(),
            kind: MediaKind::Series,
            title: self.name(),
            url: self.url(),
            image: self.image(),
            description: format!(
                "Full episodes from the Dailymotion channel \"{}\". They play from Dailymotion's own page.",
                self.channel
            ),
            genres: Vec::new(),
        }
    }
}

/// The series a playlist or episode address belongs to, and the episode's
/// video. Only series in the list.
fn parse_url(value: &str) -> Option<(&'static Series, Option<String>)> {
    let url = reqwest::Url::parse(value).ok()?;
    if !SITE.owns(&url) || url.host_str() != Some(PAGES) {
        return None;
    }
    let find = |list: &str| SERIES.iter().find(|series| series.list() == list);
    if let Some(list) = url.path().strip_prefix("/playlist/") {
        return if url.query().is_none() {
            Some((find(list)?, None))
        } else {
            None
        };
    }
    let video = url
        .path()
        .strip_prefix("/video/")
        .filter(|video| valid_id(video))?;
    let mut pairs = url.query_pairs();
    let (key, list) = pairs.next()?;
    if key != "playlist" || pairs.next().is_some() {
        return None;
    }
    Some((find(&list)?, Some(video.to_owned())))
}

#[derive(Deserialize)]
struct Page {
    #[serde(default)]
    has_more: bool,
    list: Vec<Video>,
}

#[derive(Deserialize)]
struct Video {
    id: String,
    title: String,
    duration: Option<u32>,
}

/// "1 ريا وسكينة" or "غريب الدار 1": some channels write the number alone,
/// first or last.
static BARE_NUMBER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*([0-9]{1,3})\s+\p{L}|(?:^|[^0-9])([0-9]{1,3})\s*(?:\([^)]*\)\s*)*$")
        .expect("the number pattern is valid")
});

/// The video as [`number_episodes`] reads it.
fn listed(video: Video) -> PlaylistVideo {
    let mut title = video.title;
    if episode_number(&title).is_none() {
        let bare = BARE_NUMBER
            .captures(&title)
            .and_then(|found| found.get(1).or(found.get(2)))
            .map(|number| number.as_str().to_owned());
        if let Some(number) = bare {
            title = format!("Episode {number}");
        }
    }
    PlaylistVideo {
        id: video.id,
        title,
        seconds: video.duration,
    }
}

fn parse_page(body: &str) -> Result<(Vec<PlaylistVideo>, bool), String> {
    let page: Page = serde_json::from_str(body)
        .map_err(|_| SITE.layout_changed("a playlist", "a list of videos"))?;
    let videos = page
        .list
        .into_iter()
        .filter(|video| valid_id(&video.id))
        .map(listed)
        .collect();
    Ok((videos, page.has_more))
}

/// The longest series has under 250 episodes.
const MAX_PAGES: u32 = 6;

async fn playlist_videos(playlist: &str) -> Result<Vec<PlaylistVideo>, String> {
    let mut videos = Vec::new();
    for page in 1..=MAX_PAGES {
        let url = format!(
            "https://api.dailymotion.com/playlist/{playlist}/videos?fields=id,title,duration&limit=100&page={page}"
        );
        let url = reqwest::Url::parse(&url).map_err(|error| error.to_string())?;
        let (more, has_more) = parse_page(&SITE.get(&url).await?)?;
        videos.extend(more);
        if !has_more {
            break;
        }
    }
    Ok(videos)
}

fn build_episodes(series: &Series, seasons: &[Vec<PlaylistVideo>]) -> Vec<Episode> {
    let work = series.work_id();
    let mut episodes = Vec::new();
    for (season, videos) in (1u32..).zip(seasons) {
        for (number, video) in number_episodes(videos) {
            episodes.push(Episode {
                id: format!("{work}:{video}"),
                number,
                name: format!("Episode {number}"),
                url: format!("https://{PAGES}/video/{video}?playlist={}", series.list()),
                season_id: Some(format!("{work}:season:{season}")),
                season_number: Some(season),
                season_title: Some(format!("Season {season}")),
            });
        }
    }
    episodes
}

/// The episodes the channel left out, which the list would skip in silence.
fn missing(episodes: &[Episode]) -> Vec<u32> {
    let mut gaps = Vec::new();
    let mut last = (None, 0);
    for episode in episodes {
        let before = if last.0 == episode.season_number {
            last.1
        } else {
            0
        };
        gaps.extend(before + 1..episode.number);
        last = (episode.season_number, episode.number);
    }
    gaps
}

const EPISODES_TTL: Duration = Duration::from_secs(30 * 60);
static EPISODES: LazyLock<Mutex<HashMap<&'static str, (Instant, Vec<Episode>)>>> =
    LazyLock::new(Default::default);

async fn fetch_episodes(series: &'static Series) -> Result<Vec<Episode>, String> {
    let kept = EPISODES
        .lock()
        .ok()
        .and_then(|kept| kept.get(series.list()).cloned());
    if let Some((at, episodes)) = &kept {
        if at.elapsed() < EPISODES_TTL {
            return Ok(episodes.clone());
        }
    }
    let answer = async {
        let mut seasons = Vec::new();
        for playlist in series.playlists {
            seasons.push(playlist_videos(playlist).await?);
        }
        let episodes = build_episodes(series, &seasons);
        if episodes.is_empty() {
            return Err("Dailymotion no longer lists episodes for this series.".to_owned());
        }
        Ok(episodes)
    }
    .await;
    match answer {
        Ok(episodes) => {
            if let Ok(mut kept) = EPISODES.lock() {
                kept.insert(series.list(), (Instant::now(), episodes.clone()));
            }
            Ok(episodes)
        }
        // An old list still plays.
        Err(error) => kept.map(|(_, episodes)| episodes).ok_or(error),
    }
}

fn group_cards(group: Group) -> Vec<Card> {
    SERIES
        .iter()
        .filter(|series| series.group == group)
        .map(Series::card)
        .collect()
}

fn home() -> Home {
    Home {
        rails: GROUPS
            .iter()
            .map(|(group, _, label)| Rail {
                title: (*label).to_owned(),
                items: group_cards(*group),
            })
            .collect(),
        warnings: Vec::new(),
    }
}

fn browse_filters() -> BrowseFilterOptions {
    let option = |value: &str, label: &str| BrowseFilterOption {
        value: value.to_owned(),
        label: label.to_owned(),
    };
    BrowseFilterOptions {
        genres: GROUPS
            .iter()
            .map(|(_, value, label)| option(value, label))
            .collect(),
        types: vec![option("series", "Series")],
    }
}

/// The whole list is one page.
fn browse(page: u32, genre: Option<&str>) -> Result<BrowseResult, String> {
    let items = match genre {
        _ if page > 1 => Vec::new(),
        None => SERIES.iter().map(Series::card).collect(),
        Some(genre) => {
            let (group, ..) = GROUPS
                .iter()
                .find(|(_, value, _)| *value == genre)
                .ok_or_else(|| "Unsupported Dailymotion genre filter".to_owned())?;
            group_cards(*group)
        }
    };
    Ok(BrowseResult {
        items,
        sort_options: Vec::new(),
        selected_sort: None,
        ascending: None,
    })
}

fn search(query: &str) -> Vec<Card> {
    SERIES
        .iter()
        .map(Series::card)
        .filter(|card| title_has_words(query, &card.name))
        .collect()
}

async fn fetch_anime(url: &str) -> Result<Anime, String> {
    let (series, _) =
        parse_url(url).ok_or_else(|| "Unsupported Dailymotion series URL".to_owned())?;
    let episodes = fetch_episodes(series).await?;
    let mut work = series.work();
    let gaps = missing(&episodes);
    if !gaps.is_empty() {
        let gaps: Vec<String> = gaps.iter().map(u32::to_string).collect();
        work.description
            .push_str(&format!(" Not on Dailymotion: {}.", gaps.join(", ")));
    }
    let seasons = (1u32..)
        .zip(series.playlists)
        .map(|(number, _)| Season {
            id: format!("{}:season:{number}", work.id),
            number,
            title: format!("Season {number}"),
            episodes: episodes
                .iter()
                .filter(|episode| episode.season_number == Some(number))
                .cloned()
                .collect(),
        })
        .collect();
    Ok(Anime {
        name: work.title.clone(),
        work,
        episodes,
        seasons,
        playback_item: None,
        related: Vec::new(),
    })
}

fn episode_data(url: &str) -> Result<EpisodeData, String> {
    let Some((series, Some(video))) = parse_url(url) else {
        return Err("Unsupported Dailymotion episode URL".to_owned());
    };
    let player = format!("https://{PAGES}/video/{video}");
    let provider = crate::scrape::parsing::urls::embedded_player_provider(&player)
        .ok_or_else(|| "Dailymotion's player is not allowed".to_owned())?;
    Ok(EpisodeData {
        sources: vec![Source {
            label: "Dailymotion".to_owned(),
            res: None,
            premium: false,
            src: player.clone(),
            provider_id: DAILYMOTION_PROVIDER_ID.to_owned(),
            server_id: PAGES.to_owned(),
            server_name: "Dailymotion".to_owned(),
            target: PlaybackTarget::Embed {
                url: player,
                provider: provider.to_owned(),
            },
            mime: None,
            headers: BTreeMap::new(),
            referer: None,
            subtitles: Vec::new(),
            audio_tracks: Vec::new(),
            transcript: None,
            proxied: false,
        }],
        poster: series.image(),
        thumbs: String::new(),
        thumbnail_page: String::new(),
        transcript: None,
    })
}

pub struct DailymotionAdapter;

impl ProviderAdapter for DailymotionAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: DAILYMOTION_PROVIDER_ID.to_owned(),
            name: "Dailymotion".to_owned(),
            capabilities: Capabilities::dailymotion(),
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async {
            let series = SERIES
                .iter()
                .find(|series| series.title == "السد")
                .unwrap_or(&SERIES[0]);
            fetch_episodes(series).await.map(|_| ())
        })
    }

    fn home(&self) -> AdapterFuture<'_, Home> {
        Box::pin(async { Ok(home()) })
    }

    fn browse_filters(&self) -> AdapterFuture<'_, BrowseFilterOptions> {
        Box::pin(async { Ok(browse_filters()) })
    }

    fn browse(
        &self,
        page: u32,
        genre: Option<String>,
        _catalog_type: Option<String>,
        _sort_value: Option<String>,
        _ascending: Option<bool>,
    ) -> AdapterFuture<'_, BrowseResult> {
        Box::pin(async move { browse(page, genre.as_deref()) })
    }

    fn search(&self, query: String) -> AdapterFuture<'_, Vec<Card>> {
        Box::pin(async move { Ok(search(&query)) })
    }

    fn anime(&self, url: String) -> AdapterFuture<'_, Anime> {
        Box::pin(async move { fetch_anime(&url).await })
    }

    fn episode(&self, _app: AppHandle, url: String) -> AdapterFuture<'_, EpisodeData> {
        Box::pin(async move { episode_data(&url) })
    }

    fn image(&self, url: String) -> AdapterFuture<'_, super::ImageData> {
        Box::pin(async move { SITE.image(&url).await })
    }

    fn owns_image_host(&self, host: &str) -> bool {
        SITE.owns_image_host(host)
    }

    fn work(&self, url: String) -> AdapterFuture<'_, Option<MediaWork>> {
        Box::pin(async move {
            parse_url(&url)
                .map(|(series, _)| Some(series.work()))
                .ok_or_else(|| "Unsupported Dailymotion series URL".to_owned())
        })
    }

    fn playback_items(&self, work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async move {
            let (series, _) = parse_url(&work.url)
                .ok_or_else(|| "Unsupported Dailymotion series URL".to_owned())?;
            let episodes = fetch_episodes(series).await?;
            Ok(Some(
                episodes
                    .into_iter()
                    .map(|episode| PlaybackItem {
                        id: episode.id,
                        work_id: work.id.clone(),
                        number: episode.number,
                        title: episode.name,
                        url: episode.url,
                    })
                    .collect(),
            ))
        })
    }

    fn playback_offers(
        &self,
        _app: AppHandle,
        item: PlaybackItem,
    ) -> AdapterFuture<'_, Option<Vec<PlaybackOffer>>> {
        Box::pin(async move {
            let sources = episode_data(&item.url)?.sources;
            Ok(Some(
                sources
                    .into_iter()
                    .map(|source| PlaybackOffer {
                        label: source.label,
                        resolution: None,
                        url: source.src,
                        mime: None,
                        headers: BTreeMap::new(),
                        referer: None,
                        server: Some(source.server_id),
                        embed: true,
                        subtitles: Vec::new(),
                        audio_tracks: Vec::new(),
                        transcript: None,
                    })
                    .collect(),
            ))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const BARAJ: &str = "https://www.dailymotion.com/playlist/x7u60w";
    const BARAJ_FIRST: &str = "https://www.dailymotion.com/video/x8k77uc?playlist=x7u60w";

    fn videos(titles: &[&str]) -> Vec<PlaylistVideo> {
        titles
            .iter()
            .enumerate()
            .map(|(index, title)| {
                listed(Video {
                    id: format!("x8aa{index:02}"),
                    title: (*title).to_owned(),
                    duration: Some(2500),
                })
            })
            .collect()
    }

    #[test]
    fn the_list_is_well_formed() {
        let mut playlists = HashSet::new();
        let mut names = HashSet::new();
        for series in SERIES {
            assert!(!series.playlists.is_empty(), "{}", series.title);
            for playlist in series.playlists {
                assert!(valid_id(playlist), "{playlist}");
                assert!(playlists.insert(*playlist), "{playlist} is listed twice");
            }
            assert!(
                names.insert(series.name()),
                "{} is listed twice",
                series.title
            );
            assert!(!series.channel.is_empty());
            let image = reqwest::Url::parse(&series.image()).expect("a poster");
            assert!(SITE.owns_image_host(image.host_str().unwrap()), "{image}");
            assert_eq!(
                parse_url(&series.url()).map(|(found, _)| found.list()),
                Some(series.list())
            );
        }
        for (group, ..) in GROUPS {
            assert!(!group_cards(group).is_empty());
        }
    }

    #[test]
    fn home_browse_and_search_read_the_list() {
        let home: usize = home().rails.iter().map(|rail| rail.items.len()).sum();
        assert_eq!(home, SERIES.len());
        assert_eq!(browse(1, None).unwrap().items.len(), SERIES.len());
        assert!(browse(2, None).unwrap().items.is_empty());
        assert!(browse(1, Some("korean")).is_err());
        for query in ["baraj", "السد"] {
            assert!(
                search(query).iter().any(|card| card.url == BARAJ),
                "{query}"
            );
        }
        assert!(search("one piece").is_empty());
    }

    #[test]
    fn only_listed_series_open() {
        let (series, video) = parse_url(BARAJ).expect("a series");
        assert_eq!((series.latin, video), ("Baraj", None));
        assert_eq!(series.work_id(), "dailymotion:x7u60w");
        assert_eq!(
            parse_url(BARAJ_FIRST)
                .and_then(|(_, video)| video)
                .as_deref(),
            Some("x8k77uc")
        );
        for other in [
            "https://www.dailymotion.com/playlist/x00000",
            "https://www.dailymotion.com/playlist/x7u60w?start=1",
            "https://www.dailymotion.com/video/x8k77uc",
            "https://www.dailymotion.com/video/x8k77uc?playlist=x7u60w&start=1",
            "https://www.dailymotion.com/signin?playlist=x7u60w",
            "https://api.dailymotion.com/playlist/x7u60w",
            "https://geo.dailymotion.com/video/x8k77uc?playlist=x7u60w",
            "http://www.dailymotion.com/playlist/x7u60w",
        ] {
            assert!(parse_url(other).is_none(), "{other}");
        }
    }

    #[test]
    fn an_episode_is_its_own_page() {
        let data = episode_data(BARAJ_FIRST).expect("a source");
        assert_eq!(data.sources.len(), 1);
        assert!(matches!(
            &data.sources[0].target,
            PlaybackTarget::Embed { url, provider }
                if url == "https://www.dailymotion.com/video/x8k77uc" && provider == "dailymotion"
        ));
        assert!(video_page(&data.sources[0].src).is_some());
        assert!(episode_data(BARAJ).is_err());
        for other in [
            "https://www.dailymotion.com/",
            "https://www.dailymotion.com/signin",
            "https://www.dailymotion.com/video/x8k77uc?start=1",
            "https://api.dailymotion.com/video/x8k77uc",
            "https://www.dailymotion.com.example/video/x8k77uc",
            "http://www.dailymotion.com/video/x8k77uc",
        ] {
            assert!(video_page(other).is_none(), "{other}");
        }
    }

    #[test]
    fn a_number_alone_is_the_episodes() {
        let found = |titles: &[&str]| {
            number_episodes(&videos(titles))
                .into_iter()
                .map(|(number, _)| number)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            found(&["1 ريا وسكينة", "2 ريا وسكينة", "4 ريا وسكينة"]),
            [1, 2, 4]
        );
        assert_eq!(found(&["مسلسل رجل الأقدار1", "مسلسل رجل الأقدار 3"]), [1, 3]);
        assert_eq!(
            found(&["ماسالي 2 (Arabic Dubbed)", "ماسالي 1 (Arabic Dubbed)"]),
            [1, 2]
        );
        assert_eq!(
            found(&["مسلسل السد الحلقة 1", "مسلسل السد الحلقة 2"]),
            [1, 2]
        );
    }

    #[test]
    fn a_page_of_the_api_is_read() {
        let (videos, more) = parse_page(
            r#"{"page":1,"limit":2,"total":116,"has_more":true,"list":[
                {"id":"x8k77uc","title":"مسلسل السد الحلقة 1","duration":2146},
                {"id":"../bad","title":"مسلسل السد الحلقة 2","duration":2146}]}"#,
        )
        .unwrap();
        assert!(more);
        assert_eq!(number_episodes(&videos), [(1, "x8k77uc".to_owned())]);
        assert!(parse_page("<html>").is_err());
    }

    #[test]
    fn missing_episodes_are_named() {
        let series = SERIES
            .iter()
            .find(|series| series.playlists.len() == 2)
            .expect("two seasons");
        let episodes = build_episodes(
            series,
            &[
                videos(&["الحلقة 1", "الحلقة 4"]),
                videos(&["الحلقة 2", "الحلقة 3"]),
            ],
        );
        assert_eq!(missing(&episodes), [2, 3, 1]);
        for episode in &episodes {
            assert_eq!(
                parse_url(&episode.url).map(|(found, _)| found.list()),
                Some(series.list())
            );
        }
    }

    #[tokio::test]
    #[ignore = "requires live Dailymotion"]
    async fn live_playlists_still_have_their_episodes() {
        for series in SERIES {
            let episodes = fetch_episodes(series)
                .await
                .unwrap_or_else(|error| panic!("{}: {error}", series.title));
            eprintln!(
                "{}: {} episodes, missing {:?}",
                series.title,
                episodes.len(),
                missing(&episodes)
            );
            assert!(episodes.len() > 10, "{}", series.title);
        }
    }
}
