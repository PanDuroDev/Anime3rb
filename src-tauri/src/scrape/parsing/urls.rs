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

pub(crate) fn valid_anime3rb_image_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("images.anime3rb.com")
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
