//! Reads the "direct download" section of an Anime3rb episode page. The site
//! offers 480p, 720p and 1080p to everyone and marks the smaller 1080p HEVC
//! file with a crown for its paying members; only the free ones are listed.

use super::{get, network, valid_anime3rb_episode_url};
use dom_query::{Document, Selection};
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadOption {
    pub res: u32,
    /// The size the page shows, so an estimate.
    pub size: Option<u64>,
    /// Signed by the site and valid for a few hours. Only Anime3rb has one.
    pub link: String,
}

/// A signed `https://anime3rb.com/download/<file id>` link.
pub(crate) fn valid_download_link(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else { return false };
    url.scheme() == "https"
        && matches!(url.host_str(), Some("anime3rb.com" | "www.anime3rb.com"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.path().strip_prefix("/download/").is_some_and(|id| {
            !id.is_empty() && id.chars().all(|character| character.is_ascii_alphanumeric() || character == '-')
        })
}

/// The number in "... [720p]". "[1080p HEVC]" is the members' file.
fn free_resolution(label: &str) -> Option<u32> {
    let (_, rest) = label.rsplit_once('[')?;
    rest.trim().strip_suffix(']')?.trim().strip_suffix('p')?.parse().ok()
}

/// Bytes in "... [559.21 <unit>]"; the units are Arabic words.
fn shown_size(text: &str) -> Option<u64> {
    let (_, rest) = text.rsplit_once('[')?;
    let (number, unit) = rest.trim().trim_end_matches(']').split_once(char::is_whitespace)?;
    let scale = match unit.trim().chars().next()? {
        '\u{0643}' => 1024.0,                        // kilobyte
        '\u{0645}' => 1024.0 * 1024.0,               // megabyte
        '\u{063A}' | '\u{062C}' => 1024.0_f64.powi(3), // gigabyte, two spellings
        _ => return None,
    };
    let number: f64 = number.parse().ok()?;
    (number > 0.0 && number < 10_000.0).then(|| (number * scale) as u64)
}

/// A crown (an icon of its own on the card) marks a file for paying members.
fn has_crown(card: &Selection<'_>) -> bool {
    card.select("svg").exists() || card.parent().children().iter().any(|child| child.is("svg"))
}

pub(super) fn parse_download_options(html: &str) -> Vec<DownloadOption> {
    let document = Document::from(html);
    let mut options: Vec<DownloadOption> = Vec::new();
    for link in document.select(r#"a[href*="/download/"]"#).iter() {
        let Some(href) = link.attr("href").map(|href| href.to_string()).filter(|href| valid_download_link(href)) else {
            continue;
        };
        let card = link.parent();
        let Some(res) = free_resolution(card.select("label").text().trim()) else { continue };
        // Each translation lists its own files; the first is the site's default.
        if has_crown(&card) || options.iter().any(|option| option.res == res) {
            continue;
        }
        options.push(DownloadOption { res, size: shown_size(link.text().trim()), link: href });
    }
    options.sort_by(|left, right| right.res.cmp(&left.res));
    options
}

/// The free files the site offers for an episode, best quality first.
#[tauri::command]
pub async fn episode_download_options(
    app: tauri::AppHandle,
    url: String,
    provider: String,
) -> Result<Vec<DownloadOption>, String> {
    if provider != crate::providers::ANIME3RB_PROVIDER_ID {
        return crate::provider_downloads::download_options(app, url, &provider).await;
    }
    anime3rb_options(&url).await
}

async fn anime3rb_options(url: &str) -> Result<Vec<DownloadOption>, String> {
    if !valid_anime3rb_episode_url(url) {
        return Err("This isn't an Anime3rb episode".to_owned());
    }
    let html = get(url).await.map_err(|error| {
        if error.starts_with(network::CHALLENGE_ERROR) {
            "Anime3rb is showing a browser check right now. Try again in a few minutes.".to_owned()
        } else {
            error
        }
    })?;
    let options = parse_download_options(&html);
    if options.is_empty() {
        return Err("Anime3rb offers no free download for this episode".to_owned());
    }
    Ok(options)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MEGABYTE: &str = "\u{0645}\u{064A}\u{063A}\u{0627}\u{0628}\u{0627}\u{064A}\u{062A}";

    fn free(res: u32, size: &str, id: &str) -> String {
        format!(
            r#"<div class="flex flex-col"><label>Quality [{res}p]</label>
            <a href="https://anime3rb.com/download/{id}?expires=1&amp;signature=a">Get [{size} {MEGABYTE}]</a></div>"#
        )
    }

    fn page(cards: &str) -> String {
        format!(r#"<div wire:key="download.1"><div class="flex flex-wrap">{cards}</div></div>
            <a href="https://anime3rb.com/titles/one-piece/download">Everything</a>"#)
    }

    #[test]
    fn lists_the_free_files_and_never_the_crowned_one() {
        let crowned = format!(
            r#"<div class="relative"><svg></svg><div><label>Small [1080p HEVC]</label>
            <a href="https://anime3rb.com/download/vip?expires=1&amp;signature=a">Get [410.84 {MEGABYTE}]</a></div>
            <a href="https://anime3rb.com/hevc"><svg></svg></a></div>"#
        );
        let html = page(&format!("{crowned}{}{}{}", free(480, "103.18", "c"), free(1080, "559.21", "a"), free(720, "244.03", "b")));
        let options = parse_download_options(&html);
        assert_eq!(options.iter().map(|option| option.res).collect::<Vec<_>>(), [1080, 720, 480]);
        assert_eq!(options[0].link, "https://anime3rb.com/download/a?expires=1&signature=a");
        assert_eq!(options[0].size, Some((559.21 * 1024.0 * 1024.0) as u64));
    }

    #[test]
    fn a_crown_wins_over_an_ordinary_label() {
        let crowned = r#"<div class="relative"><svg></svg><div><label>High [1080p]</label>
            <a href="https://anime3rb.com/download/vip?signature=a">Get</a></div></div>"#;
        assert!(parse_download_options(&page(crowned)).is_empty());
    }

    #[test]
    fn keeps_the_first_translation_of_each_quality() {
        let html = page(&format!("{}{}", free(720, "10", "first"), free(720, "20", "second")));
        let options = parse_download_options(&html);
        assert_eq!(options.len(), 1);
        assert!(options[0].link.contains("/first?"));
    }

    #[test]
    fn accepts_only_the_sites_own_download_links() {
        assert!(valid_download_link("https://anime3rb.com/download/a375cb32-2cef?expires=1&signature=a"));
        for link in [
            "http://anime3rb.com/download/a",
            "https://anime3rb.com.evil.example/download/a",
            "https://anime3rb.com/download/",
            "https://anime3rb.com/download/a/b",
            "https://anime3rb.com/titles/one-piece/download",
            "https://user@anime3rb.com/download/a",
        ] {
            assert!(!valid_download_link(link), "{link}");
        }
    }

    /// Run with --ignored.
    #[tokio::test]
    #[ignore = "hits the live site"]
    async fn live_options() {
        let options = anime3rb_options("https://anime3rb.com/episode/one-piece/1100").await.unwrap();
        for option in &options {
            println!("{}p {:?}", option.res, option.size);
        }
        assert_eq!(options.iter().map(|option| option.res).collect::<Vec<_>>(), [1080, 720, 480]);
    }
}
