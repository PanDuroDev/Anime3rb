//! YouTube provider: series their owners publish whole on YouTube.
//!
//! This is not a search of all of YouTube. It is the list in [`SERIES`]:
//! playlists of full episodes on the channel of the series, its producer or
//! its broadcaster, each checked by hand (December 2026) for complete,
//! numbered episodes that YouTube lets other apps embed. Re-uploads are left
//! out, and so are official channels that turned embedding off ("حريم
//! السلطان", "العهد").
//!
//! - Home, Browse and Search read the list, so they are instant and cost
//!   nothing.
//! - Episodes are read from the playlist when a title is opened, the way the
//!   music side reads YouTube (`music/playlist.rs`).
//! - Playback is YouTube's own embedded player, in view, in whatever quality
//!   YouTube has. Nothing is taken out of it, so there are no downloads.
//!
//! A work is `https://www.youtube.com/playlist?list=<PLAYLIST>` and an episode
//! `https://www.youtube.com/watch?v=<VIDEO>&list=<PLAYLIST>`. A series with a
//! playlist per season goes by its first one.
//!
//! The provider is on by default; `ANIME3RB_ENABLE_YOUTUBE_PROVIDER=0` hides it.

use crate::music::playlist::{PlaylistVideo, playlist_videos, valid_playlist_id, valid_video_id};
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
use std::collections::{BTreeMap, HashMap};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub const YOUTUBE_PROVIDER_ID: &str = "youtube";
pub(crate) const ENABLE_FLAG: &str = "ANIME3RB_ENABLE_YOUTUBE_PROVIDER";

const SITE: Site = Site {
    id: YOUTUBE_PROVIDER_ID,
    name: "YouTube",
    hosts: &["www.youtube.com"],
    image_hosts: &["i.ytimg.com", "image.tmdb.org"],
    max_page_bytes: 4 * 1024 * 1024,
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Group {
    Turkish,
    Historical,
    Levantine,
    Egyptian,
}
use Group::{Egyptian, Historical, Levantine, Turkish};

/// Browse value and label, in Home's order.
const GROUPS: [(Group, &str, &str); 4] = [
    (Turkish, "turkish", "Turkish series"),
    (Historical, "historical", "Historical series"),
    (Levantine, "levantine", "Syrian and Lebanese series"),
    (Egyptian, "egyptian", "Egyptian series"),
];

struct Series {
    group: Group,
    title: &'static str,
    /// The original or Latin name; empty when it adds nothing.
    latin: &'static str,
    /// Who publishes it.
    channel: &'static str,
    /// `tmdb:<image>`, or `yt:<video>/<size>` for a series TMDB has no poster of.
    poster: &'static str,
    /// One per season. The first one names the series and never changes.
    playlists: &'static [&'static str],
}

#[rustfmt::skip]
const SERIES: &[Series] = &[
    Series { group: Historical, title: "قيامة أرطغرل", latin: "Diriliş Ertuğrul", channel: "tabii عربي", poster: "tmdb:rOar34cNLn2sgDH5FmAa1bvMpBv", playlists: &["PLZhY-MJA-pw-hzp40xUApZd8LLgJEZD53"] },
    Series { group: Historical, title: "المؤسس عثمان", latin: "Kuruluş Osman", channel: "المؤسس عثمان - Kuruluş Osman", poster: "tmdb:tu4BWsGFHcYDWulZwHxylA91vo0", playlists: &["PLVjgzgggDfJHhaE3AdB53FDlFYWGotZ8c"] },
    Series { group: Historical, title: "الأخوة بربروس", latin: "Barbaroslar", channel: "TRT دراما", poster: "tmdb:f4Ih65EVp6SQc8E89bQ7NbyGeei", playlists: &["PLhQ-0joa8ZrrXoHhTA6Zu3MFhFfxn5zMO"] },
    Series { group: Historical, title: "خير الدين بربروس: مرسوم السلطان", latin: "Barbaros Hayreddin", channel: "TRT دراما", poster: "tmdb:fq6y8hxX3mp9kQIGmc5UpXyplJa", playlists: &["PLhQ-0joa8ZrrMwNObJncBJVeYaRQrTC7M"] },
    Series { group: Historical, title: "السلطان عبد الحميد الثاني", latin: "Payitaht Abdülhamid", channel: "tabii عربي", poster: "tmdb:fmaWiokhUVDsVkCfoWaQEDFZFFP", playlists: &["PLZhY-MJA-pw-rT0lOgq4b3-0RbsHUjC6w"] },
    Series { group: Historical, title: "كوت العمارة", latin: "Mehmetçik Kut'ül Amare", channel: "TRT دراما", poster: "tmdb:8DdZHf7mKcUT3u1YIAkYZ5X856C", playlists: &["PLhQ-0joa8ZrqUA_uQNeH0X84PQ5nJrhU7"] },
    Series { group: Historical, title: "يونس إيمره", latin: "Yunus Emre", channel: "tabii عربي", poster: "tmdb:l2kTvitWN7tnpZGf4vb5MxK4TGf", playlists: &["PLZhY-MJA-pw9N-6525QcQaExI6rjs7I5H", "PLhQ-0joa8ZrrnyFgnkEeNn3fzitNGCM6P"] },
    Series { group: Historical, title: "فيلينتا", latin: "Filinta", channel: "tabii عربي", poster: "tmdb:eNdSgIZfMAAwPwjWfxgxCcT32do", playlists: &["PLZhY-MJA-pw9ytExzrqIM5QsoWJt9BK-a"] },
    Series { group: Turkish, title: "زهرة الثالوث", latin: "Hercai", channel: "زهرة الثالوث - Hercai", poster: "tmdb:6VGJ281Lk2gbrTqZlegKqevzG7D", playlists: &["PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49"] },
    Series { group: Turkish, title: "الحفرة", latin: "Çukur", channel: "Çukur - مسلسل الحفرة مدبلج بالعربية", poster: "tmdb:fBXDSBDw5Zug6E2xTB265LzYVKz", playlists: &["PLmdtdNMaPWrvuLCbNnGUmrmO-JRL7ntfe"] },
    Series { group: Turkish, title: "حب أعمى", latin: "Kara Sevda", channel: "حب أعمى - Kara Sevda", poster: "tmdb:qEkRGqfoV9ziKiPLOa3fZaaYjhG", playlists: &["PLZbyDagGD6qmKnc7CPg5BL2cJ194xmvzR"] },
    Series { group: Turkish, title: "الطائر المبكر", latin: "Erkenci Kuş", channel: "Erkenci Kuş - مسلسل الطائر المبكر", poster: "tmdb:jzBKRWBNFrkKSqxKW3iDF2lXj0l", playlists: &["PLykZYDZfqvRNinAva50qRXN2kifHZXdO3"] },
    Series { group: Turkish, title: "حب للإيجار", latin: "Kiralık Aşk", channel: "مسلسل حب للايجار | Kiralık Aşk", poster: "tmdb:xuarVMbyxXFRpuVScZadhjNtkBn", playlists: &["PL4aY3NJGlXrFzJfyKy2hGSahWKN4YFOvo"] },
    Series { group: Turkish, title: "ابنة السفير", latin: "Sefirin Kızı", channel: "Sefirin Kızı - ابنة السفير", poster: "tmdb:wkCIfkSUb71xjq0y8POOYHn1cll", playlists: &["PL0WistzfmNtwVrlyvhx_7pbiQc1WMQYtz"] },
    Series { group: Turkish, title: "الأزهار الحزينة", latin: "Kırgın Çiçekler", channel: "الأزهار الحزينة - Kırgın Çiçekler", poster: "tmdb:oG89tsgnlVjyMOCSKizkKTlff1q", playlists: &["PLH8vOzwIRVBugy5VjaSy0THWposDfwoMz"] },
    Series { group: Turkish, title: "المنظمة", latin: "Teşkilat", channel: "TRT دراما", poster: "tmdb:d9deRu03wbPIokp4qveLzrlUTLW", playlists: &["PLhQ-0joa8Zrqbs38ggRn3xkUwAyhJdUnN"] },
    Series { group: Turkish, title: "طعم الحب", latin: "Hangimiz Sevmedik", channel: "TRT دراما", poster: "tmdb:kESr2ZR3mKiVVMGoc1Yp8AQ2gXD", playlists: &["PLhQ-0joa8ZrraXUdPodAI5YRvOntan_g9"] },
    Series { group: Turkish, title: "اسمي ملك", latin: "Benim Adım Melek", channel: "TRT دراما", poster: "tmdb:kTU4D2yQ3x0wb314Qlx7etZlPe7", playlists: &["PLhQ-0joa8ZrpVIWcRuNrgQxrHg7MJxJHL"] },
    Series { group: Turkish, title: "شقة الأبرياء", latin: "Masumlar Apartmanı", channel: "tabii عربي", poster: "tmdb:xjkAKLvDuRxmy39758wiJhbWYXF", playlists: &["PLZhY-MJA-pw9iHCCr9UllF0DGHN1vDqI4"] },
    Series { group: Turkish, title: "لا تترك يدي", latin: "Elimi Bırakma", channel: "tabii عربي", poster: "tmdb:budGPvu6oms8qvMWSxjqL4HAis3", playlists: &["PLZhY-MJA-pw98MT9Svlo4cdR9m_7S8QdQ"] },
    Series { group: Turkish, title: "البطل", latin: "Şampiyon", channel: "TRT دراما", poster: "tmdb:owfzusEvdSBbZFmrqWqLpUfHScj", playlists: &["PLhQ-0joa8Zrp_QGGhllGXuw2Aqs64APgd"] },
    Series { group: Turkish, title: "سيلا", latin: "Sıla", channel: "atv عربي", poster: "tmdb:fKdDCsuNIMvhTz5JCMA1UgTyPjv", playlists: &["PL2aaS4Ft2L95zs7vKOX1CjfrGvwOqYDvW"] },
    Series { group: Turkish, title: "تلك حياتي أنا", latin: "O Hayat Benim", channel: "O Hayat Benim مسلسل تلك حياتي أنا", poster: "tmdb:yfNZ9KS0EF59GdBsnjv2tPtlzZz", playlists: &["PLBUMPUhP4Ccs"] },
    Series { group: Turkish, title: "السيد الخطأ", latin: "Bay Yanlış", channel: "Bay Yanlış - مسلسل السيد الخطأ", poster: "tmdb:gLIgB9hWc14ffEnH7MLV9V2E1OP", playlists: &["PLMcA3BDVoZJM"] },
    Series { group: Turkish, title: "اسمعني", latin: "Duy Beni", channel: "Duy Beni - اسمعني", poster: "tmdb:wxpu7cWd7Td1LlreFyZVJLrzMjV", playlists: &["PLUPnA1RsNS-o"] },
    Series { group: Turkish, title: "السحلية", latin: "Kertenkele", channel: "atv عربي", poster: "tmdb:gCjQUtULRefYdeJjXWw3YSQlAJz", playlists: &["PL2aaS4Ft2L94lY005q9FYbqApoOKy7q86"] },
    Series { group: Turkish, title: "العنبر", latin: "Kehribar", channel: "atv عربي", poster: "tmdb:3XJIvFLDiwSHDmfF5Jl2dsaPj48", playlists: &["PL2aaS4Ft2L95fH0oyFVbjpLSdygpxUUID"] },
    Series { group: Turkish, title: "نارين", latin: "Bir Bulut Olsam", channel: "مسلسلات تركية مدبلجة للعربية", poster: "tmdb:eBusD6hCWYxObX7IDCSyGQzutcP", playlists: &["PLxVO2OHXlCf91Bab23fQhEoy6J7xIHv2G"] },
    Series { group: Turkish, title: "الحلم الضائع", latin: "Genco", channel: "مسلسلات تركية مدبلجة للعربية", poster: "tmdb:okHuxa5Kat3TmxZedvykqz1HIFh", playlists: &["PLxVO2OHXlCf-IfK3KhIWDtujVHuDENt0f"] },
    Series { group: Turkish, title: "رائحة طفل", latin: "Evlat Kokusu", channel: "مسلسلات تركية مدبلجة للعربية", poster: "tmdb:1TWlH9nQPGd1L5pVFdk8ANUEY3D", playlists: &["PLxVO2OHXlCf9rFJ9dj1LZ3y0SZWu27p7Y"] },
    Series { group: Turkish, title: "السبورة السوداء", latin: "Kara Tahta", channel: "TRT دراما", poster: "tmdb:txhQmzIusnG6MKFAlTiFjhV3H4i", playlists: &["PLhQ-0joa8Zrpq-FT_2VFYFxxA62_c_h9s"] },
    Series { group: Turkish, title: "طباخ السلطان", latin: "Yamak Ahmet", channel: "TRT دراما", poster: "tmdb:eTwG0nKS3cw5hxHJzNpaaWbzwge", playlists: &["PLhQ-0joa8ZrpoVWvfEbcvVN2DZstYw7oX"] },
    Series { group: Turkish, title: "الفراشات الزرقاء", latin: "Mavi Kelebekler", channel: "TRT دراما", poster: "tmdb:rBvjcsRmPVvQhpqeyksDfxmaqkk", playlists: &["PLhQ-0joa8ZroR7_C2J4kqvzODI-8aBfzc"] },
    Series { group: Turkish, title: "أخفيتك في قلبي", latin: "Seni Kalbime Sakladım", channel: "TRT دراما", poster: "tmdb:6rS6HSd2nn0sqDPMefEhrw7W4KE", playlists: &["PLhQ-0joa8Zrod3eagcD2MZ9hMRMkpajCt"] },
    Series { group: Turkish, title: "وجع القلب", latin: "", channel: "tabii عربي", poster: "yt:-o3qhQ2Jfys/hq720", playlists: &["PLZhY-MJA-pw_7eHRoF02q78o8wfLYzwg9"] },
    Series { group: Turkish, title: "ملحمة الشجرة السوداء", latin: "Kara Ağaç Destanı", channel: "tabii عربي", poster: "tmdb:xpehS6WOy1S4l41cdOw6rrOmet8", playlists: &["PLZhY-MJA-pw9nxWSxofN7-cPjJxT49ODU"] },
    Series { group: Turkish, title: "الراية", latin: "Sancak", channel: "TRT دراما", poster: "tmdb:vlyQk1qV85ivpCJvt3EVTs9Egw", playlists: &["PLhQ-0joa8ZrpLhbw_k_p_gh7pln0MnOyc"] },
    Series { group: Turkish, title: "القلعة", latin: "", channel: "tabii عربي", poster: "yt:LOx_y5yeDYE/hq720", playlists: &["PLWG95YSRBYzs"] },
    Series { group: Levantine, title: "الهيبة", latin: "Al Hayba", channel: "Cedars Drama", poster: "tmdb:heUxSI3Ul0L53XuziidcWv9GoQo", playlists: &["PLhJ7d8cmqVdkUGddpGiU1Re700sZP9LWj"] },
    Series { group: Levantine, title: "ما فيي", latin: "Ma Fiyi", channel: "Cedars Drama", poster: "tmdb:zbKZuvBVm8SH4v3dnMzBOefyqA5", playlists: &["PLhJ7d8cmqVdlWEJ_TaELxygSiUj1baS-o", "PLhJ7d8cmqVdlmdwyL0iLuYVBYun4pSo-R"] },
    Series { group: Levantine, title: "2020", latin: "", channel: "Cedars Drama", poster: "tmdb:pUSO0tIfpsAWapxsNEmKSMk2YJl", playlists: &["PLhJ7d8cmqVdkbGuZPYOwbKhCjdI60DDqJ"] },
    Series { group: Levantine, title: "ظرف أسود", latin: "Zarf Aswad", channel: "Cedars Drama", poster: "tmdb:lLPjX074Jj4ghf0U5exwC82kezE", playlists: &["PLQC9-yLPPCYw"] },
    Series { group: Levantine, title: "الكل دفع الثمن", latin: "Al Kol Dafa Al Thaman", channel: "Cedars Drama", poster: "yt:saP8UFMSyJ8/hq720", playlists: &["PLe0AswCF6leE"] },
    Series { group: Levantine, title: "ولاد سلطان", latin: "Awlad Soultan", channel: "Golden Line", poster: "tmdb:1qnUtqMwJXmjYQm5jcCvkXKZu74", playlists: &["PLdIk8FqxvKK0"] },
    Series { group: Levantine, title: "على صفيح ساخن", latin: "Ala Safeeh Sakhn", channel: "Golden Line", poster: "tmdb:5tr7KTjK5TvXYNvxbS8GAT65Cir", playlists: &["PLIk8Bq7-G4rY"] },
    Series { group: Levantine, title: "النويلاتي", latin: "Al Nwaylati", channel: "Golden Line", poster: "tmdb:4Qbffql5vv9BE6lGPdERmT97iuV", playlists: &["PLN7zMrbDcFi8"] },
    Series { group: Levantine, title: "وردة شامية", latin: "Warda Shamya", channel: "Golden Line", poster: "tmdb:ixWNUROA39BZFc16jCryGjQ0slO", playlists: &["PLdFB-VED3r70"] },
    Series { group: Levantine, title: "هارون الرشيد", latin: "Haroun Al Rasheed", channel: "Golden Line", poster: "tmdb:zwjq5Ud9Kl7IMyK8bc0LFSZuJ9q", playlists: &["PLRX6HYF9EeCU"] },
    Series { group: Levantine, title: "صقار", latin: "Sakar", channel: "Golden Line", poster: "tmdb:2Canz3jtBLiKDc9K6ameQ6rRoqV", playlists: &["PLB9o4pdDtkN0"] },
    Series { group: Levantine, title: "سنة أولى زواج", latin: "Sana Oula Zawaj", channel: "Golden Line", poster: "tmdb:p9YlipI5Le7q1bysBUwLaLbGDd2", playlists: &["PLHZk02QLc-4g"] },
    Series { group: Levantine, title: "زوج تحت الإقامة الجبرية", latin: "Zawj Taht Al Iqama Al Jabria", channel: "Golden Line", poster: "tmdb:wKfphzUhW7Uiz50XxwwQ8WvH57A", playlists: &["PLVurcrGEJLCc"] },
    Series { group: Egyptian, title: "لن أعيش في جلباب أبي", latin: "Lan Aeesh Fi Gelbab Abi", channel: "ماسبيرو دراما", poster: "tmdb:9hN6TAz3WOYFbWQ1Qa6kVFcDw81", playlists: &["PLRh7qWd2skgA"] },
    Series { group: Egyptian, title: "الضوء الشارد", latin: "Al Daw Al Shared", channel: "ماسبيرو دراما", poster: "tmdb:w0EPqJTmQGfV8JMKNg1eUizTnko", playlists: &["PLXCmbwOnfIXc"] },
    Series { group: Egyptian, title: "امرأة من زمن الحب", latin: "Imraa Min Zaman Al Hob", channel: "ماسبيرو دراما", poster: "tmdb:5ORLiz1FLLYdUhCAt6Umpm0mBEb", playlists: &["PLOZjMcK0uoEo"] },
    Series { group: Egyptian, title: "الوتد", latin: "Al Watad", channel: "ماسبيرو دراما", poster: "tmdb:8YnxEBiTZJSDG4uoyHs476AgYcY", playlists: &["PLNaqGXNGrgNU"] },
    Series { group: Egyptian, title: "الناس في كفر عسكر", latin: "Al Nas Fi Kafr Askar", channel: "ماسبيرو دراما", poster: "tmdb:vgDSy5M40nFznYOwD3BpgeIav6Q", playlists: &["PL9KkecclNUBSI4esaG63LZTcqYFJk6opT"] },
    Series { group: Egyptian, title: "التوأم", latin: "Al Tawam", channel: "ماسبيرو دراما", poster: "tmdb:xK94dUkZvFsdmAJDe1YFj1gxiMp", playlists: &["PLMm7DnEIEL-U"] },
    Series { group: Egyptian, title: "السقوط في بئر سبع", latin: "Al Sokout Fi Beer Sabaa", channel: "ماسبيرو دراما", poster: "tmdb:6hOpyqbQxgcypuKcjXEHpfCYI3x", playlists: &["PLVg-8WeoO0gI"] },
    Series { group: Egyptian, title: "حلم العمر", latin: "Helm Al Omr", channel: "ماسبيرو دراما", poster: "yt:tczD5bFgxGE/hqdefault", playlists: &["PLQEoQjXdk5_M"] },
    Series { group: Egyptian, title: "فرقة ناجي عطا الله", latin: "Nagy Attallah Squad", channel: "Synergy تامر مرسي", poster: "tmdb:3nGe1TFfjSqVmR4znqr74hiFU8l", playlists: &["PLWUAvH5k8Dfc"] },
    Series { group: Egyptian, title: "أيوب", latin: "Ayoub", channel: "Synergy تامر مرسي", poster: "tmdb:aAC9U3UnFzQsH0g4HgnicT6nb90", playlists: &["PLeKzPmtDVUWY"] },
    Series { group: Egyptian, title: "مليكة", latin: "Malika", channel: "Synergy تامر مرسي", poster: "tmdb:nPcdrgcuo2ZJT0iVZnNO7sfebuG", playlists: &["PLN1aEyDYxvEw"] },
    Series { group: Egyptian, title: "الطبال", latin: "Al Tabbal", channel: "Synergy تامر مرسي", poster: "tmdb:nXUwsVUaRFtwZuCeFHZ6I6xbJW4", playlists: &["PLdWKX1cRYBL8"] },
    Series { group: Egyptian, title: "وضع أمني", latin: "Wad Amni", channel: "Synergy تامر مرسي", poster: "tmdb:ue8z2LKW1VGlTRyrADT7FsRA7O2", playlists: &["PLB8bvpWQVe38"] },
];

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
        format!("https://www.youtube.com/playlist?list={}", self.list())
    }

    fn work_id(&self) -> String {
        format!("{YOUTUBE_PROVIDER_ID}:{}", self.list())
    }

    fn image(&self) -> String {
        match self.poster.split_once(':') {
            Some(("tmdb", image)) => format!("https://image.tmdb.org/t/p/w500/{image}.jpg"),
            Some((_, image)) => format!("https://i.ytimg.com/vi/{image}.jpg"),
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
        let genres = if self.group == Historical {
            vec!["Historical".to_owned()]
        } else {
            Vec::new()
        };
        MediaWork {
            id: self.work_id(),
            provider: YOUTUBE_PROVIDER_ID.to_owned(),
            kind: MediaKind::Series,
            title: self.name(),
            url: self.url(),
            image: self.image(),
            description: format!(
                "Full episodes from the official YouTube channel \"{}\", in YouTube's own player.",
                self.channel
            ),
            genres,
        }
    }
}

/// The series a playlist or episode address belongs to, and the episode's
/// video. Only series in the list: an address can't make the app open any
/// other playlist.
fn parse_url(value: &str) -> Option<(&'static Series, Option<String>)> {
    let url = reqwest::Url::parse(value).ok()?;
    if !SITE.owns(&url) {
        return None;
    }
    let (mut list, mut video) = (None, None);
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "list" if list.is_none() => list = Some(value.into_owned()),
            "v" if video.is_none() => video = Some(value.into_owned()),
            _ => return None,
        }
    }
    let list = list.filter(|list| valid_playlist_id(list))?;
    let series = SERIES.iter().find(|series| series.list() == list)?;
    match (url.path(), video) {
        ("/playlist", None) => Some((series, None)),
        ("/watch", Some(video)) if valid_video_id(&video) => Some((series, Some(video))),
        _ => None,
    }
}

/// Trailers, teasers and recaps sit in some of the playlists.
const SHORTEST_EPISODE_S: u32 = 10 * 60;

/// How the channels write an episode's number, the surest first.
static NUMBER: LazyLock<[Regex; 4]> = LazyLock::new(|| {
    [
        r"(?:الحلق[ةه]|حلق[ةه])[^0-9]{0,14}([0-9]{1,3})(?:[^0-9]|$)",
        r"(?i)\bep(?:isode)?\b[^0-9]{0,6}([0-9]{1,3})(?:[^0-9]|$)",
        r"(?:^|[^\p{L}])ح\s*([0-9]{1,3})(?:[^0-9]|$)",
        r"(?:^|[^0-9])([0-9]{1,3})\s*[-.]?\s*(?:الحلق[ةه]|حلق[ةه])",
    ]
    .map(|pattern| Regex::new(pattern).expect("the number patterns are valid"))
});

fn episode_number(title: &str) -> Option<u32> {
    let title: String = title
        .chars()
        .map(|character| match character {
            '\u{0660}'..='\u{0669}' => char::from(b'0' + (character as u32 - 0x0660) as u8),
            other => other,
        })
        .collect();
    NUMBER
        .iter()
        .find_map(|pattern| pattern.captures(&title)?[1].parse().ok())
        .filter(|number| *number > 0)
}

/// A playlist's episodes by number. Some playlists run from the last episode
/// to the first, and a few titles have a wrong number or none: the episodes
/// beside them say which it is. What still has no place (a copy, a special)
/// is left out.
fn number_episodes(videos: &[PlaylistVideo]) -> Vec<(u32, String)> {
    let mut episodes: Vec<(Option<u32>, &PlaylistVideo)> = videos
        .iter()
        .filter(|video| {
            video
                .seconds
                .is_none_or(|seconds| seconds >= SHORTEST_EPISODE_S)
        })
        .filter(|video| !matches!(video.title.as_str(), "Private video" | "Deleted video"))
        .map(|video| (episode_number(&video.title), video))
        .collect();

    let known: Vec<u32> = episodes.iter().filter_map(|(number, _)| *number).collect();
    if known.is_empty() {
        return (1..)
            .zip(episodes)
            .map(|(number, (_, video))| (number, video.id.clone()))
            .collect();
    }
    let falling = known.windows(2).filter(|pair| pair[1] < pair[0]).count();
    if falling * 2 > known.len().saturating_sub(1) {
        episodes.reverse();
    }

    let last = known.iter().copied().max().unwrap_or(0);
    let mut taken: HashMap<u32, usize> = HashMap::new();
    for index in 0..episodes.len() {
        let Some(number) = episodes[index].0 else {
            continue;
        };
        let Some(&other) = taken.get(&number) else {
            taken.insert(number, index);
            continue;
        };
        // 70, 72, 72, 73: the first of the two is 71.
        let before = number - 1;
        if before > 0
            && other + 1 == index
            && !known.contains(&before)
            && !taken.contains_key(&before)
        {
            episodes[other].0 = Some(before);
            taken.insert(before, other);
            taken.insert(number, index);
        } else if number + 1 < last
            && !known.contains(&(number + 1))
            && !taken.contains_key(&(number + 1))
        {
            episodes[index].0 = Some(number + 1);
            taken.insert(number + 1, index);
        } else {
            episodes[index].0 = None;
        }
    }
    for index in 0..episodes.len() {
        if episodes[index].0.is_some() {
            continue;
        }
        let guess = match index.checked_sub(1) {
            Some(previous) => episodes[previous].0.map(|number| number + 1),
            None => episodes
                .get(1)
                .and_then(|(next, _)| *next)
                .and_then(|next| next.checked_sub(1)),
        };
        let finale = episodes[index].1.title.contains("الأخيرة");
        if let Some(guess) =
            guess.filter(|guess| *guess > 0 && (*guess < last || (finale && *guess == last + 1)))
        {
            if !taken.contains_key(&guess) {
                episodes[index].0 = Some(guess);
                taken.insert(guess, index);
            }
        }
    }

    let mut numbered: Vec<(u32, String)> = episodes
        .into_iter()
        .filter_map(|(number, video)| Some((number?, video.id.clone())))
        .collect();
    numbered.sort_by_key(|(number, _)| *number);
    numbered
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
                url: format!(
                    "https://www.youtube.com/watch?v={video}&list={}",
                    series.list()
                ),
                season_id: Some(format!("{work}:season:{season}")),
                season_number: Some(season),
                season_title: Some(format!("Season {season}")),
            });
        }
    }
    episodes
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
            return Err("YouTube no longer lists episodes for this series.".to_owned());
        }
        Ok(episodes)
    }
    .await;
    match answer {
        Ok(episodes) => {
            crate::provider_reliability::record_success(YOUTUBE_PROVIDER_ID);
            if let Ok(mut kept) = EPISODES.lock() {
                kept.insert(series.list(), (Instant::now(), episodes.clone()));
            }
            Ok(episodes)
        }
        Err(error) => {
            crate::provider_reliability::record_failure(YOUTUBE_PROVIDER_ID, &error);
            // An old list still plays.
            kept.map(|(_, episodes)| episodes).ok_or(error)
        }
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
                .ok_or_else(|| "Unsupported YouTube genre filter".to_owned())?;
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
    let (series, _) = parse_url(url).ok_or_else(|| "Unsupported YouTube series URL".to_owned())?;
    let episodes = fetch_episodes(series).await?;
    let work = series.work();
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
    let Some((_, Some(video))) = parse_url(url) else {
        return Err("Unsupported YouTube episode URL".to_owned());
    };
    let player = format!("https://www.youtube-nocookie.com/embed/{video}");
    let provider = crate::scrape::parsing::urls::embedded_player_provider(&player)
        .ok_or_else(|| "YouTube's player is not allowed".to_owned())?;
    Ok(EpisodeData {
        sources: vec![Source {
            label: "YouTube".to_owned(),
            res: None,
            premium: false,
            src: player.clone(),
            provider_id: YOUTUBE_PROVIDER_ID.to_owned(),
            server_id: "www.youtube-nocookie.com".to_owned(),
            server_name: "YouTube".to_owned(),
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
        poster: format!("https://i.ytimg.com/vi/{video}/hqdefault.jpg"),
        thumbs: String::new(),
        thumbnail_page: String::new(),
        external: None,
        transcript: None,
    })
}

pub struct YouTubeAdapter;

impl ProviderAdapter for YouTubeAdapter {
    fn entry(&self) -> ProviderEntry {
        ProviderEntry {
            id: YOUTUBE_PROVIDER_ID.to_owned(),
            name: "YouTube".to_owned(),
            capabilities: Capabilities::youtube(),
        }
    }

    fn health_check(&self) -> AdapterFuture<'_, ()> {
        Box::pin(async {
            let series = SERIES
                .iter()
                .find(|series| series.title == "القلعة")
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
                .ok_or_else(|| "Unsupported YouTube series URL".to_owned())
        })
    }

    fn playback_items(&self, work: MediaWork) -> AdapterFuture<'_, Option<Vec<PlaybackItem>>> {
        Box::pin(async move {
            let (series, _) =
                parse_url(&work.url).ok_or_else(|| "Unsupported YouTube series URL".to_owned())?;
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

    const HERCAI: &str = "https://www.youtube.com/playlist?list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49";
    const HERCAI_FIRST: &str =
        "https://www.youtube.com/watch?v=cZeO_M8GL9A&list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49";

    fn video(number: usize, title: &str) -> PlaylistVideo {
        PlaylistVideo {
            id: format!("video{number:06}"),
            title: title.to_owned(),
            seconds: Some(2500),
        }
    }

    fn numbers(titles: &[&str]) -> Vec<(u32, usize)> {
        let videos: Vec<_> = titles
            .iter()
            .enumerate()
            .map(|(index, title)| video(index, title))
            .collect();
        number_episodes(&videos)
            .into_iter()
            .map(|(number, id)| (number, id.trim_start_matches("video").parse().unwrap()))
            .collect()
    }

    #[test]
    fn the_list_is_well_formed() {
        let mut playlists = HashSet::new();
        let mut names = HashSet::new();
        for series in SERIES {
            assert!(!series.playlists.is_empty(), "{}", series.title);
            for playlist in series.playlists {
                assert!(valid_playlist_id(playlist), "{playlist}");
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
        }
        for (group, ..) in GROUPS {
            assert!(!group_cards(group).is_empty());
        }
    }

    #[test]
    fn search_reads_the_list_in_either_script() {
        let found = |query: &str| {
            search(query)
                .into_iter()
                .map(|card| card.url)
                .collect::<Vec<_>>()
        };
        assert_eq!(found("زهرة الثالوث"), [HERCAI]);
        assert_eq!(found("زهره الثالوث"), [HERCAI]);
        assert_eq!(found("hercai"), [HERCAI]);
        assert_eq!(found("cukur").len(), 1);
        assert!(found("one piece").is_empty());
    }

    #[test]
    fn home_and_browse_list_every_series_once() {
        let home: usize = home().rails.iter().map(|rail| rail.items.len()).sum();
        assert_eq!(home, SERIES.len());
        assert_eq!(browse(1, None).unwrap().items.len(), SERIES.len());
        assert!(browse(2, None).unwrap().items.is_empty());
        assert!(browse(1, Some("egyptian")).unwrap().items.len() < SERIES.len());
        assert!(browse(1, Some("korean")).is_err());
    }

    #[test]
    fn only_listed_series_open() {
        let (series, video) = parse_url(HERCAI).expect("a series");
        assert_eq!((series.latin, video), ("Hercai", None));
        assert_eq!(
            series.work_id(),
            "youtube:PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49"
        );
        assert_eq!(
            parse_url(HERCAI_FIRST)
                .and_then(|(_, video)| video)
                .as_deref(),
            Some("cZeO_M8GL9A")
        );
        for other in [
            "https://www.youtube.com/playlist?list=PLaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "https://www.youtube.com/watch?v=cZeO_M8GL9A",
            "https://www.youtube.com/watch?v=bad&list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49",
            "https://www.youtube.com/playlist?list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49&x=1",
            "https://m.youtube.com/playlist?list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49",
            "http://www.youtube.com/playlist?list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49",
        ] {
            assert!(parse_url(other).is_none(), "{other}");
        }
    }

    #[test]
    fn an_episode_plays_in_youtubes_player() {
        let data = episode_data(HERCAI_FIRST).expect("a source");
        assert_eq!(data.sources.len(), 1);
        assert!(matches!(
            &data.sources[0].target,
            PlaybackTarget::Embed { url, provider }
                if url == "https://www.youtube-nocookie.com/embed/cZeO_M8GL9A" && provider == "youtube"
        ));
        assert!(episode_data(HERCAI).is_err());
    }

    #[test]
    fn numbers_are_read_however_the_channel_writes_them() {
        for (title, number) in [
            ("مسلسل زهرة الثالوث - الحلقة 1 | مدبلج", Some(1)),
            ("المؤسس عثمان | الحلقة ١٠٩ الطويلة", Some(109)),
            ("قيامة أرطغرل | الحلقة الكاملة 150", Some(150)),
            ("مسلسل 2020 | الحلقة 7 | بطولة نادين نسيب نجيم", Some(7)),
            (
                "وضع أمني - الحلقة الأولى - بطولة عمرو سعد | Wade3 Amny - Ep 1",
                Some(1),
            ),
            ("إمرأة من زمن الحب ح33 | لحظة انتظرها الجميع", Some(33)),
            ("الوتد حلقة 25 | هدي سلطان", Some(25)),
            ("الحلقة الأخيرة 2024", None),
            ("أقوى مشاهد مسلسل سيلا", None),
        ] {
            assert_eq!(episode_number(title), number, "{title}");
        }
    }

    #[test]
    fn episodes_come_in_order_whichever_way_the_playlist_runs() {
        assert_eq!(
            numbers(&["الحلقة 1", "الحلقة 2", "الحلقة 3"]),
            [(1, 0), (2, 1), (3, 2)]
        );
        assert_eq!(
            numbers(&["الحلقة 3", "الحلقة 2", "الحلقة 1"]),
            [(1, 2), (2, 1), (3, 0)]
        );
        assert_eq!(numbers(&["أول", "ثان"]), [(1, 0), (2, 1)]);
    }

    #[test]
    fn wrong_and_missing_numbers_are_read_from_the_neighbours() {
        assert_eq!(
            numbers(&["الحلقة 1", "الحلقة 3", "الحلقة 3", "الحلقة 4"]),
            [(1, 0), (2, 1), (3, 2), (4, 3)]
        );
        assert_eq!(
            numbers(&["الحلقة الأولى", "الحلقة 2", "بدون رقم", "الحلقة 4"]),
            [(1, 0), (2, 1), (3, 2), (4, 3)]
        );
        // A copy of an episode and a special have no place.
        assert_eq!(
            numbers(&["الحلقة 1", "الحلقة 2", "الحلقة 2", "الحلقة 3", "كواليس"]),
            [(1, 0), (2, 1), (3, 3)]
        );
        assert_eq!(
            numbers(&["الحلقة 1", "الحلقة 2", "الحلقة الأخيرة"]),
            [(1, 0), (2, 1), (3, 2)]
        );
    }

    #[test]
    fn trailers_are_not_episodes() {
        let mut videos = vec![
            video(1, "الحلقة 1"),
            video(2, "إعلان الحلقة 2"),
            video(3, "الحلقة 2"),
        ];
        videos[1].seconds = Some(60);
        assert_eq!(number_episodes(&videos).len(), 2);
        assert_eq!(number_episodes(&videos)[1].1, "video000003");
    }

    #[test]
    fn a_playlist_is_a_season() {
        let series = SERIES
            .iter()
            .find(|series| series.playlists.len() == 2)
            .expect("a series of two seasons");
        let episodes = build_episodes(
            series,
            &[vec![video(1, "الحلقة 1")], vec![video(2, "الحلقة 1")]],
        );
        assert_eq!(
            episodes
                .iter()
                .map(|episode| episode.season_number)
                .collect::<Vec<_>>(),
            [Some(1), Some(2)]
        );
        for episode in &episodes {
            assert_eq!(
                parse_url(&episode.url).map(|(found, _)| found.list()),
                Some(series.list())
            );
        }
    }

    #[tokio::test]
    #[ignore = "requires live YouTube"]
    async fn live_playlists_still_have_their_episodes() {
        for series in SERIES {
            let episodes = fetch_episodes(series)
                .await
                .unwrap_or_else(|error| panic!("{}: {error}", series.title));
            let last = episodes
                .iter()
                .map(|episode| episode.number)
                .max()
                .unwrap_or(0);
            eprintln!("{}: {} episodes, last {last}", series.title, episodes.len());
            // YouTube leaves out what a channel blocks where the test runs: "أيوب"
            // lists 6 of its 30 in the United States.
            assert!(!episodes.is_empty(), "{}", series.title);
        }
    }
}
