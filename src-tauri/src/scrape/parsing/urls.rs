use super::super::KITSU_PAGE_SIZE;

pub(crate) fn valid_kitsu_image_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && matches!(url.host_str(), Some("media.kitsu.app" | "media.kitsu.io"))
}

pub(crate) fn kitsu_episode_page_offset(episode_number: u32) -> u32 {
    episode_number.saturating_sub(1) / KITSU_PAGE_SIZE * KITSU_PAGE_SIZE
}

pub(crate) fn valid_anime3rb_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
}

pub(crate) fn valid_anime3rb_url(url: &reqwest::Url, route: &str) -> bool {
    matches!(url.scheme(), "https")
        && matches!(url.host_str(), Some("anime3rb.com" | "www.anime3rb.com"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && url
            .path()
            .strip_prefix(route)
            .is_some_and(valid_anime3rb_slug)
}

pub(crate) fn anime3rb_title_slug(anime_url: &str) -> Result<String, String> {
    let parsed = reqwest::Url::parse(anime_url).map_err(|error| error.to_string())?;
    if !valid_anime3rb_url(&parsed, "/titles/") {
        return Err("Unsupported anime page URL".to_string());
    }
    Ok(parsed.path().trim_start_matches("/titles/").to_string())
}

pub(crate) fn valid_anime3rb_episode_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };

    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("anime3rb.com" | "www.anime3rb.com"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
    {
        return false;
    }

    let Some(route) = url.path().strip_prefix("/episode/") else {
        return false;
    };
    let segments: Vec<_> = route.split('/').collect();

    // The live site uses /episode/{anime-slug}/{episode-number}.
    // Single-segment legacy-looking URLs redirect to the homepage and are not valid episodes.
    match segments.as_slice() {
        [anime_slug, episode_number] => {
            valid_anime3rb_slug(anime_slug)
                && !episode_number.is_empty()
                && episode_number.chars().all(|character| character.is_ascii_digit())
                && episode_number
                    .parse::<u32>()
                    .map(|number| number > 0)
                    .unwrap_or(false)
        }
        _ => false,
    }
}

pub(crate) fn valid_vid3rb_player_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    let host = url.host_str().unwrap_or_default();
    let path = url.path();
    let supported_path = ["/player", "/embed"].iter().any(|prefix| {
        let prefix = *prefix;
        path == prefix
            || path
                .strip_prefix(prefix)
                .is_some_and(|suffix| suffix.starts_with('/'))
    });
    url.scheme() == "https"
        && (host == "vid3rb.com" || host.ends_with(".vid3rb.com"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && supported_path
}

pub(crate) fn valid_vid3rb_thumbnail_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("thumbnails.vid3rb.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && url.path().starts_with('/')
        && url.path().ends_with("/thumbnails.vtt")
}

/// Posters come from the image CDN, but catalogue cards with relative image
/// paths resolve to the main site, so both Anime3rb hosts are accepted.
pub(crate) fn valid_anime3rb_image_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("images.anime3rb.com" | "anime3rb.com" | "www.anime3rb.com")
        )
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
}

/// Video hosts are provider/CDN controlled and can change independently of Anime3rb.
/// Keep the native boundary strict about transport and URL authority without pinning
/// playback to one provider hostname.
pub(crate) fn valid_video_source_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    // URL parsers may retain brackets around IPv6 literals and accept a trailing
    // DNS dot. Normalize both before rejecting local names and IP-literal hosts.
    let host = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host)
        .trim_end_matches('.');
    let local_suffixes = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && !host.eq_ignore_ascii_case("localhost")
        && !local_suffixes.iter().any(|suffix| host.ends_with(suffix))
        && host.parse::<std::net::IpAddr>().is_err()
        && host.split('.').count() >= 2
}

/// The iframe group of the shared third-party file hosts (vidtube, streamtape,
/// voe, ...) that TopCinema and ArabSeed servers point at. The webview runs
/// them in an opaque sandbox.
pub(crate) const FILEHOST_EMBEDS: &str = "filehost";

/// Resolve an embedded player only for providers explicitly approved by the app.
/// Host matching is exact: subdomains and lookalike suffixes are not trusted.
pub(crate) fn embedded_player_provider(value: &str) -> Option<&'static str> {
    let url = reqwest::Url::parse(value).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
    {
        return None;
    }

    match url.host_str()? {
        "topcinema.media"
        | "web.topcinema.cam"
        | "web10.topcinema.cam"
        | "anafast.org"
        | "bysejikuar.com"
        | "dsvplay.com"
        | "hgcloud.to"
        | "luluvdo.com"
        | "mixdrop.top"
        | "mp4plus.org"
        | "mp5.okhd.site"
        | "play.abyssplayer.com"
        | "rty1.film77.xyz"
        | "streamhls.to"
        | "upzur.com"
        | "vidara.to"
        | "vidmoly.net"
        | "vidoba.org"
        | "vidspeed.org"
        | "vidspeeds.org"
        | "voe.sx"
        // topcineema.com servers (December 2026), from Ajaxat/Single/Server.php.
        | "byseqekaho.com"
        | "d0o0d.com"
        | "down.vidtube.one"
        | "firestream.to"
        | "goodstream.one"
        | "lulustream.com"
        | "mixdrop.ps"
        | "ok.ru"
        | "okstream.online"
        | "streamhide.online"
        | "streamtape.cc"
        | "updown.cam"
        | "uptostream.com"
        | "uqload.co"
        | "uqload.cx"
        | "uqload.io"
        | "uqload.is"
        | "uqload.net"
        // ArabSeed servers (December 2026), behind m.myseed.pics/vid/.
        | "vidmoly.org"
        | "bysezejataos.com"
        | "playmogo.com"
        // Ahwak TV servers (December 2026), from see.php server tabs.
        | "1vid.xyz"
        | "bysesukior.com"
        | "send.now"
        | "uqload.vc" => Some(FILEHOST_EMBEDS),
        // YouTube's own player, for the official series of the YouTube provider.
        "www.youtube-nocookie.com" => Some("youtube"),
        _ => None,
    }
}

/// Sites also link reviewed players as `www.<host>`, the same player under a
/// name the allowlist does not carry. Only a host whose bare form is reviewed
/// is rewritten.
pub(crate) fn without_www(url: reqwest::Url) -> reqwest::Url {
    let Some(bare) = url.host_str().and_then(|host| host.strip_prefix("www.")).map(str::to_owned) else {
        return url;
    };
    let mut rewritten = url.clone();
    if rewritten.set_host(Some(&bare)).is_ok() && embedded_player_provider(rewritten.as_str()).is_some() {
        return rewritten;
    }
    url
}

#[cfg(test)]
mod embedded_player_tests {
    use super::{embedded_player_provider, without_www, FILEHOST_EMBEDS};

    #[test]
    fn www_is_dropped_only_for_reviewed_hosts() {
        let bare = |value: &str| without_www(reqwest::Url::parse(value).unwrap()).to_string();
        assert_eq!(bare("https://www.vidspeed.org/embed-a.html"), "https://vidspeed.org/embed-a.html");
        assert_eq!(bare("https://www.ok.ru/videoembed/1"), "https://ok.ru/videoembed/1");
        assert_eq!(bare("https://www.unknown.example/e/1"), "https://www.unknown.example/e/1");
        assert_eq!(bare("https://ok.ru/videoembed/1"), "https://ok.ru/videoembed/1");
    }

    #[test]
    fn accepts_only_the_approved_https_embedded_hosts() {
        for url in [
            "https://topcinema.media/embed/film/1",
            "https://web.topcinema.cam/player?id=1",
            "https://web10.topcinema.cam/embed/episode/2",
            "https://mp5.okhd.site/embed-6vmsvu62usaz.html",
            "https://rty1.film77.xyz/embed-evxm4nwfuabh.html",
            "https://vidoba.org/embed/1",
            "https://mp4plus.org/embed-0bwbsp7wkdo2.html",
            "https://voe.sx/e/1",
            "https://play.abyssplayer.com/embed/1",
            "https://down.vidtube.one/embed-1a4247ufqyva.html",
            "https://okstream.online/embed-a4gch5k74nim.html",
            "https://updown.cam/embed-udd4a8jid5lg-1280x640.html",
            "https://d0o0d.com/e/rkamvumdr7ax",
            "https://byseqekaho.com/e/yeaol9flj826",
            "https://firestream.to/e/3eMOW-dd",
            "https://streamtape.cc/e/rorJAqlxMMfbjbX",
            "https://lulustream.com/e/jdxs50l3mtr1",
            "https://ok.ru/videoembed/6988493818565",
            "https://uqload.io/embed-8f86630exopi.html",
            // Ahwak TV (see.php) servers.
            "https://1vid.xyz/embed-ok7dyh9zunti.html",
            "https://bysesukior.com/e/bg5nj6bedhr9",
            "https://send.now/embed-hgiuatjay86y.html",
            "https://uqload.vc/32r1vzm4d9mu.html",
        ] {
            assert_eq!(embedded_player_provider(url), Some(FILEHOST_EMBEDS));
        }
    }

    #[test]
    fn youtube_plays_in_its_own_player() {
        assert_eq!(embedded_player_provider("https://www.youtube-nocookie.com/embed/cZeO_M8GL9A"), Some("youtube"));
    }

    #[test]
    fn rejects_lookalikes_and_unsafe_url_authorities() {
        for url in [
            "https://youtube-nocookie.com.attacker.example/embed/cZeO_M8GL9A",
            "http://topcinema.media/embed/1",
            "https://topcinema.media.attacker.example/embed/1",
            "https://attacker.topcinema.media/embed/1",
            "https://topcinema.media:8443/embed/1",
            "https://user@topcinema.media/embed/1",
            "https://topcinema.media/embed/1#fragment",
            "http://mp5.okhd.site/embed-1.html",
            "https://mp5.okhd.site.attacker.example/embed-1.html",
            "https://attacker.mp5.okhd.site/embed-1.html",
            "https://mp5.okhd.site:8443/embed-1.html",
            "https://user@voe.sx/e/1",
            "https://voe.sx/e/1#fragment",
            "https://ok.ru.attacker.example/videoembed/1",
            "https://m.ok.ru/videoembed/1",
            "https://vidtube.one/embed-1.html",
            "https://1vid.xyz.attacker.example/embed-1.html",
            "https://attacker.1vid.xyz/embed-1.html",
            "http://send.now/embed-1.html",
        ] {
            assert_eq!(embedded_player_provider(url), None, "unexpectedly accepted {url}");
        }
    }
}

pub(crate) fn valid_episode_artwork_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    matches!(
        url.host_str(),
        Some(
            "media.kitsu.app"
                | "media.kitsu.io"
                | "artworks.thetvdb.com"
                | "image.tmdb.org"
                | "cdn.anidb.net"
                | "cdn.nogitsu.com"
        )
    )
}
