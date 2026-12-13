//! The interface is English-only. Providers publish their own labels in Arabic,
//! so provider data is normalized here before it reaches the frontend: generated
//! episode and season names, server labels and genres become English, and any
//! remaining Arabic-script label is replaced or dropped rather than shown.

use std::collections::HashMap;

use dom_query::Document;

use super::parsing::sources::Source;
use super::{Anime, Episode};

/// True when the text contains Arabic-script characters (including the
/// Arabic Supplement and presentation-form blocks).
pub(super) fn has_arabic(text: &str) -> bool {
    text.chars().any(|character| {
        matches!(character,
            '\u{0600}'..='\u{06FF}'
                | '\u{0750}'..='\u{077F}'
                | '\u{08A0}'..='\u{08FF}'
                | '\u{FB50}'..='\u{FDFF}'
                | '\u{FE70}'..='\u{FEFF}')
    })
}

/// English display label for a provider genre slug such as `slice-of-life`.
pub(super) fn genre_label(slug: &str) -> String {
    match slug {
        "sci-fi" => "Sci-Fi".to_owned(),
        "slice-of-life" => "Slice of Life".to_owned(),
        "cgdct" => "CGDCT".to_owned(),
        "avant-garde" => "Avant Garde".to_owned(),
        _ => slug
            .split(['-', '_'])
            .filter(|word| !word.is_empty())
            .map(|word| {
                let mut characters = word.chars();
                characters
                    .next()
                    .map(|first| first.to_uppercase().chain(characters).collect::<String>())
                    .unwrap_or_default()
            })
            .collect::<Vec<_>>()
            .join(" "),
    }
}

/// Maps each genre's visible provider label to its English URL slug, read from
/// the `/genre/<slug>` links the provider renders on the same page.
pub(super) fn genre_slugs_by_label(html: &str) -> HashMap<String, String> {
    let document = Document::from(html);
    let mut slugs = HashMap::new();
    for element in document.select("[href*='/genre/']").iter() {
        let Some(href) = element.attr("href") else { continue };
        let Some((_, rest)) = href.split_once("/genre/") else { continue };
        let slug = rest
            .split(['/', '?', '#'])
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        if slug.is_empty() || !slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            continue;
        }
        let mut words: Vec<String> = element
            .text()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        // Genre index links append a title count badge.
        if words.last().is_some_and(|word| word.chars().all(|c| c.is_ascii_digit())) {
            words.pop();
        }
        let label = words.join(" ");
        if !label.is_empty() {
            slugs.entry(label).or_insert(slug);
        }
    }
    slugs
}

/// English genre labels for a title: Latin labels pass through, Arabic labels
/// are resolved through the page's genre links, and unresolved ones are dropped.
pub(super) fn english_genres(raw: Vec<String>, slugs: &HashMap<String, String>) -> Vec<String> {
    let mut genres: Vec<String> = Vec::new();
    for genre in raw {
        let trimmed = genre.split_whitespace().collect::<Vec<_>>().join(" ");
        let label = if !has_arabic(&trimmed) {
            Some(trimmed)
        } else {
            slugs.get(&trimmed).map(|slug| genre_label(slug))
        };
        if let Some(label) = label.filter(|label| !label.is_empty()) {
            if !genres.iter().any(|existing| existing.eq_ignore_ascii_case(&label)) {
                genres.push(label);
            }
        }
    }
    genres
}

fn english_episode_name(episode: &Episode) -> String {
    if has_arabic(&episode.name) || episode.name.trim().is_empty() {
        format!("Episode {}", episode.number)
    } else {
        episode.name.clone()
    }
}

fn english_season_title(title: &str, number: Option<u32>) -> String {
    if !has_arabic(title) {
        return title.to_owned();
    }
    number.map_or_else(|| "Season".to_owned(), |number| format!("Season {number}"))
}

fn localize_episode(episode: &mut Episode) {
    episode.name = english_episode_name(episode);
    if let Some(title) = episode.season_title.as_ref() {
        episode.season_title = Some(english_season_title(title, episode.season_number));
    }
}

/// Normalize a title's provider labels for the English-only interface.
pub(super) fn localize_anime(anime: &mut Anime) {
    anime.work.genres = std::mem::take(&mut anime.work.genres)
        .into_iter()
        .filter(|genre| !has_arabic(genre))
        .collect();
    anime.episodes.iter_mut().for_each(localize_episode);
    for season in &mut anime.seasons {
        season.title = english_season_title(&season.title, Some(season.number));
        season.episodes.iter_mut().for_each(localize_episode);
    }
    if let Some(item) = anime.playback_item.as_mut() {
        if has_arabic(&item.title) {
            item.title = anime.name.clone();
        }
    }
}

/// Western digits from a label, accepting Arabic-Indic and Persian digits.
fn label_number(label: &str) -> Option<String> {
    let digits: String = label
        .chars()
        .filter_map(|character| match character {
            '0'..='9' => Some(character),
            '\u{0660}'..='\u{0669}' => char::from_u32(character as u32 - 0x0660 + 0x30),
            '\u{06F0}'..='\u{06F9}' => char::from_u32(character as u32 - 0x06F0 + 0x30),
            _ => None,
        })
        .collect();
    (!digits.is_empty()).then_some(digits)
}

fn english_server_label(label: &str) -> String {
    if !has_arabic(label) {
        return label.to_owned();
    }
    label_number(label).map_or_else(|| "Server".to_owned(), |number| format!("Server {number}"))
}

/// Replace Arabic server and quality labels with English ones.
pub(super) fn localize_sources(sources: &mut [Source]) {
    for source in sources {
        source.label = english_server_label(&source.label);
        source.server_name = english_server_label(&source.server_name);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Arabic sample text is built from code points so the source stays ASCII.
    fn arabic(code_points: &[u32]) -> String {
        code_points.iter().filter_map(|&point| char::from_u32(point)).collect()
    }

    #[test]
    fn detects_arabic_script() {
        assert!(has_arabic(&arabic(&[0x0623, 0x0643, 0x0634, 0x0646])));
        assert!(!has_arabic("Action"));
        assert!(!has_arabic(""));
    }

    #[test]
    fn formats_genre_slugs_as_english_labels() {
        assert_eq!(genre_label("action"), "Action");
        assert_eq!(genre_label("martial-arts"), "Martial Arts");
        assert_eq!(genre_label("sci-fi"), "Sci-Fi");
        assert_eq!(genre_label("slice-of-life"), "Slice of Life");
    }

    #[test]
    fn resolves_arabic_genres_through_the_pages_genre_links() {
        let action = arabic(&[0x0623, 0x0643, 0x0634, 0x0646]);
        let shounen = arabic(&[0x0634, 0x0648, 0x0646, 0x064A, 0x0646]);
        let html = format!(
            r#"<a href="https://anime3rb.com/genre/action" class="genre"> {action} <span class="badge">2551</span> </a>
               <span href="https://anime3rb.com/genre/shounen">{shounen}</span>"#
        );
        let slugs = genre_slugs_by_label(&html);
        let unknown = arabic(&[0x0645, 0x062C, 0x0647, 0x0648, 0x0644]);

        assert_eq!(
            english_genres(vec![action, shounen, unknown, "Drama".into()], &slugs),
            vec!["Action", "Shounen", "Drama"]
        );
    }

    #[test]
    fn replaces_arabic_server_labels_with_numbered_english_ones() {
        let server = arabic(&[0x0633, 0x064A, 0x0631, 0x0641, 0x0631]);
        assert_eq!(english_server_label(&format!("{server} 11")), "Server 11");
        assert_eq!(english_server_label(&format!("{server} {}", arabic(&[0x0664]))), "Server 4");
        assert_eq!(english_server_label(&server), "Server");
        assert_eq!(english_server_label("1080p"), "1080p");
    }

    #[test]
    fn names_episodes_and_seasons_in_english() {
        let episode_word = arabic(&[0x0627, 0x0644, 0x062D, 0x0644, 0x0642, 0x0629]);
        let mut episode = Episode {
            id: "x".into(),
            number: 6,
            name: format!("{episode_word} 6"),
            url: String::new(),
            season_id: None,
            season_number: Some(2),
            season_title: Some(arabic(&[0x0627, 0x0644, 0x0645, 0x0648, 0x0633, 0x0645])),
        };
        localize_episode(&mut episode);

        assert_eq!(episode.name, "Episode 6");
        assert_eq!(episode.season_title.as_deref(), Some("Season 2"));
    }
}
