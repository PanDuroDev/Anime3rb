//! Search text as people type it, and the spellings a site may store instead.

/// Trims, collapses whitespace and drops Arabic diacritics (harakat), the
/// tatweel stretch and invisible direction marks, which no site's search
/// matches on. Arabic-Indic digits (the default on phone Arabic keyboards)
/// become the Western digits titles are stored with.
pub(super) fn clean(query: &str) -> String {
    query
        .chars()
        .filter(|character| !is_arabic_mark(*character) && !is_invisible_format(*character))
        .map(western_digit)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_arabic_mark(character: char) -> bool {
    matches!(character, '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{0640}' | '\u{06D6}'..='\u{06ED}')
}

/// Zero-width spaces and joiners, direction marks and embeddings, the Arabic
/// letter mark and the BOM: pasted or phone-typed text often carries them.
fn is_invisible_format(character: char) -> bool {
    matches!(character, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{061C}' | '\u{FEFF}')
}

/// ٠١٢…٩ and the Persian ۰۱۲…۹ as 0–9.
fn western_digit(character: char) -> char {
    match character {
        '\u{0660}'..='\u{0669}' => char::from(b'0' + (character as u32 - 0x0660) as u8),
        '\u{06F0}'..='\u{06F9}' => char::from(b'0' + (character as u32 - 0x06F0) as u8),
        other => other,
    }
}

/// The common written variants folded together: hamza forms of alef, alef
/// maqsura, taa marbuta. `None` when the query has none of them.
pub(super) fn arabic_spelling_variant(query: &str) -> Option<String> {
    let folded: String = query
        .chars()
        .map(|character| match character {
            'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
            'ى' => 'ي',
            'ة' => 'ه',
            'ؤ' => 'و',
            'ئ' => 'ي',
            // Persian keyboards' kaf and yeh.
            'ک' => 'ك',
            'ی' => 'ي',
            other => other,
        })
        .collect();
    (folded != query).then_some(folded)
}

/// The other ways a site may spell an Arabic query that found nothing, most
/// likely first: the folded spelling ([`arabic_spelling_variant`]), then the
/// formal one people often skip typing (a word-final ه that is really ة, as
/// in "العمالقه" → "العمالقة"; a word-initial ا that carries hamza, as in
/// "اكاديمية" → "أكاديمية"). Folding alone cannot reach a catalogue that
/// stores only the formal spelling.
pub(super) fn arabic_spelling_variants(query: &str) -> Vec<String> {
    let mut variants = Vec::new();
    let mut push = |candidate: String| {
        if candidate != query && !variants.contains(&candidate) {
            variants.push(candidate);
        }
    };
    if let Some(folded) = arabic_spelling_variant(query) {
        push(folded);
    }
    let formal = query
        .split(' ')
        .map(|word| {
            let word: String = word.chars().map(|character| match character {
                'ک' => 'ك',
                'ی' => 'ي',
                other => other,
            }).collect();
            let letters: Vec<char> = word.chars().collect();
            if letters.len() < 3 || !letters.iter().all(|letter| is_arabic_letter(*letter)) {
                return word;
            }
            let mut letters = letters;
            if letters[letters.len() - 1] == 'ه' {
                *letters.last_mut().expect("three letters") = 'ة';
            }
            if letters[0] == 'ا' && letters[1] != 'ل' {
                letters[0] = 'أ';
            }
            letters.into_iter().collect()
        })
        .collect::<Vec<_>>()
        .join(" ");
    push(formal);
    variants
}

fn is_arabic_letter(character: char) -> bool {
    matches!(character, '\u{0621}'..='\u{064A}' | '\u{0671}'..='\u{06D3}')
}

/// Text reduced for comparing a query with a result's title: lower case,
/// Latin accents and Arabic spelling variants folded, punctuation as spaces.
fn match_text(text: &str) -> String {
    let text = plain_latin(&clean(text)).to_lowercase();
    let text = arabic_spelling_variant(&text).unwrap_or(text);
    text.chars()
        .map(|character| if character.is_alphanumeric() { character } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Words too common to show that a title matches: articles and particles,
/// and the release words every catalogue repeats ("Movie", "الموسم").
const FILLER_WORDS: &[&str] = &[
    "the", "of", "a", "an", "and", "on", "in", "no", "to", "al", "el",
    "movie", "film", "season", "part", "series", "episode", "tv",
    "و", "في", "من", "فيلم", "مسلسل", "انمي", "الموسم", "الحلقه", "الجزء",
];

/// The words of a query that say what is wanted; all of them when the query
/// is only filler words.
fn telling_words(text: &str) -> Vec<&str> {
    let all = words(text);
    let telling: Vec<&str> = all.iter().copied().filter(|word| !FILLER_WORDS.contains(word)).collect();
    if telling.is_empty() { all } else { telling }
}

fn words(text: &str) -> Vec<&str> {
    text.split(' ').filter(|word| !word.is_empty()).collect()
}

/// How well a title answers a query: the whole query as a phrase, then how
/// many of its words the title contains.
fn relevance(query: &str, name: &str) -> (bool, usize) {
    let (query, name) = (match_text(query), match_text(name));
    if query.is_empty() {
        return (false, 0);
    }
    let padded = format!(" {name} ");
    let phrase = padded.contains(&format!(" {query} "));
    let name_words = words(&name);
    let matched = telling_words(&query).iter().filter(|word| name_words.contains(word)).count();
    (phrase, matched)
}

/// Orders a provider's results so the titles that contain what was typed come
/// first, and among equals works (series, films) before single episodes. Some
/// sites (Akwam) match any one word of a multi-word query and list those hits
/// first, so "one piece" opened with "One Last Order". The sort is stable:
/// equally relevant results keep the site's order. When no result names the
/// whole query the site's order stands: Anime3rb finds "attack on titan" under
/// its romaji title, which no word comparison can see.
pub(super) fn rank_results(query: &str, cards: &mut [super::Card]) {
    if !cards.iter().any(|card| relevance(query, &card.name).0) {
        return;
    }
    cards.sort_by_cached_key(|card| {
        let (phrase, matched) = relevance(query, &card.name);
        (std::cmp::Reverse(phrase), std::cmp::Reverse(matched), card.episode.is_some())
    });
}

/// Whether a result found for an English title (the fallback for an Arabic
/// query) is that title at all: it must share a distinctive word with it.
/// Some sites answer any search with their nearest guesses, so "Al Hayba"
/// brought back unrelated anime.
pub(super) fn matches_title(title: &str, name: &str) -> bool {
    let (title, name) = (match_text(title), match_text(name));
    let name_words = words(&name);
    words(&title)
        .into_iter()
        .filter(|word| word.chars().count() >= 3 && !FILLER_WORDS.contains(word))
        .any(|word| name_words.contains(&word))
}

/// Whether a title has every telling word of a query, the last one perhaps
/// still being typed. For a provider that searches a list of its own.
pub(crate) fn title_has_words(query: &str, name: &str) -> bool {
    let (query, name) = (match_text(query), match_text(name));
    let name_words = words(&name);
    let telling = telling_words(&query);
    let Some((last, whole)) = telling.split_last() else {
        return false;
    };
    let typing = last.chars().count() >= 3;
    whole.iter().all(|word| name_words.contains(word))
        && name_words.iter().any(|word| word == last || (typing && word.starts_with(last)))
}

/// A Latin title as a site's search box expects it: "Naruto Shippūden" →
/// "Naruto Shippuden".
pub(super) fn plain_latin(title: &str) -> String {
    title
        .chars()
        .map(|character| match character {
            'á' | 'à' | 'â' | 'ä' | 'ā' | 'ã' => 'a',
            'Á' | 'À' | 'Â' | 'Ä' | 'Ā' | 'Ã' => 'A',
            'é' | 'è' | 'ê' | 'ë' | 'ē' => 'e',
            'É' | 'È' | 'Ê' | 'Ë' | 'Ē' => 'E',
            'í' | 'ì' | 'î' | 'ï' | 'ī' => 'i',
            'Í' | 'Ì' | 'Î' | 'Ï' | 'Ī' => 'I',
            'ó' | 'ò' | 'ô' | 'ö' | 'ō' | 'õ' => 'o',
            'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Ō' | 'Õ' => 'O',
            'ú' | 'ù' | 'û' | 'ü' | 'ū' => 'u',
            'Ú' | 'Ù' | 'Û' | 'Ü' | 'Ū' => 'U',
            'ñ' => 'n',
            'Ñ' => 'N',
            'ç' => 'c',
            'Ç' => 'C',
            'ş' => 's',
            'Ş' => 'S',
            'ğ' => 'g',
            'Ğ' => 'G',
            'ı' => 'i',
            'İ' => 'I',
            other => other,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_arabic_is_cleaned_without_changing_letters() {
        assert_eq!(clean("  نَارُوتُو   شيبودن "), "ناروتو شيبودن");
        assert_eq!(clean("الهيـــبة"), "الهيبة");
        assert_eq!(clean("One  Piece"), "One Piece");
    }

    #[test]
    fn invisible_marks_and_arabic_digits_are_normalised() {
        assert_eq!(clean("\u{200F}ون\u{200C} بيس\u{061C}"), "ون بيس");
        assert_eq!(clean("\u{FEFF}naruto\u{200B}"), "naruto");
        assert_eq!(clean("باب الحارة ١٠"), "باب الحارة 10");
        assert_eq!(clean("ون بيس ۲"), "ون بيس 2");
        // Non-breaking and other Unicode spaces collapse like ordinary ones.
        assert_eq!(clean("هجوم\u{00A0}العمالقة\u{2009} "), "هجوم العمالقة");
    }

    #[test]
    fn spelling_variants_fold_hamza_maqsura_and_taa_marbuta() {
        assert_eq!(arabic_spelling_variant("أكاديمية").as_deref(), Some("اكاديميه"));
        assert_eq!(arabic_spelling_variant("موسى").as_deref(), Some("موسي"));
        assert_eq!(arabic_spelling_variant("ناروتو"), None);
        assert_eq!(arabic_spelling_variant("naruto"), None);
        assert_eq!(arabic_spelling_variant("الهیبة").as_deref(), Some("الهيبه"));
        assert_eq!(arabic_spelling_variant("کابتن").as_deref(), Some("كابتن"));
    }

    #[test]
    fn formal_spellings_are_tried_after_the_folded_one() {
        assert_eq!(arabic_spelling_variants("هجوم العمالقه"), ["هجوم العمالقة"]);
        assert_eq!(arabic_spelling_variants("اكاديمية"), ["اكاديميه", "أكاديمية"]);
        assert_eq!(arabic_spelling_variants("هجوم العمالقة"), ["هجوم العمالقه"]);
        // The article is not a hamza seat, and short or Latin words stay.
        assert_eq!(arabic_spelling_variants("الهيبه"), ["الهيبة"]);
        assert!(arabic_spelling_variants("ناروتو").is_empty());
        assert!(arabic_spelling_variants("naruto").is_empty());
        assert!(arabic_spelling_variants("ون بيس").is_empty());
    }

    fn card(name: &str, episode: Option<u32>) -> crate::scrape::Card {
        crate::scrape::Card { name: name.into(), url: format!("https://example.test/{name}"), image: String::new(), episode }
    }

    fn names(cards: &[crate::scrape::Card]) -> Vec<&str> {
        cards.iter().map(|card| card.name.as_str()).collect()
    }

    #[test]
    fn a_listed_title_is_found_by_its_words_in_either_script() {
        let name = "زهرة الثالوث (Hercai)";
        for query in ["زهرة الثالوث", "زهره الثالوث", "مسلسل زهرة الثالوث", "الثالوث", "hercai", "HERC"] {
            assert!(title_has_words(query, name), "{query}");
        }
        for query in ["زهرة القصر", "he", "", "ال"] {
            assert!(!title_has_words(query, name), "{query}");
        }
        assert!(title_has_words("cukur", "الحفرة (Çukur)"));
        assert!(title_has_words("erkenci kus", "الطائر المبكر (Erkenci Kuş)"));
        assert!(title_has_words("sila", "سيلا (Sıla)"));
    }

    #[test]
    fn results_containing_the_whole_query_come_first() {
        let mut cards = vec![
            card("Furious Attack", None),
            card("Grizzly Attack", None),
            card("Attack on Titan الموسم الرابع", None),
            card("Attack 13", None),
            card("Attack on Titan: The Last Attack", None),
        ];
        rank_results("attack on titan", &mut cards);
        assert_eq!(names(&cards), [
            "Attack on Titan الموسم الرابع",
            "Attack on Titan: The Last Attack",
            "Furious Attack",
            "Grizzly Attack",
            "Attack 13",
        ]);

        let mut cards = vec![card("Best Medicine الموسم الثاني", None), card("ون بيس مدبلج", None)];
        rank_results("ون بيس", &mut cards);
        assert_eq!(names(&cards), ["ون بيس مدبلج", "Best Medicine الموسم الثاني"]);

        // A shared particle ("on") is not a match.
        let mut cards = vec![card("Attack on Finland", None), card("Titan A.E.", None), card("Titan Attack", None), card("Attack on Titan", None)];
        rank_results("attack on titan", &mut cards);
        assert_eq!(names(&cards), ["Attack on Titan", "Titan Attack", "Attack on Finland", "Titan A.E."]);

        // Nothing names the whole query: the site's order stands.
        let mut cards = vec![card("Shingeki no Kyojin", None), card("Shingeki no Kyojin Movie: The Last Attack", None)];
        rank_results("attack on titan", &mut cards);
        assert_eq!(names(&cards), ["Shingeki no Kyojin", "Shingeki no Kyojin Movie: The Last Attack"]);
    }

    #[test]
    fn ranking_folds_spelling_and_case_and_puts_works_before_episodes() {
        let mut cards = vec![
            card("انمي Naruto الحلقة 220", Some(220)),
            card("Boruto", None),
            card("ناروتو شيبودن", None),
            card("NARUTO", None),
        ];
        rank_results("naruto", &mut cards);
        assert_eq!(names(&cards), ["NARUTO", "انمي Naruto الحلقة 220", "Boruto", "ناروتو شيبودن"]);

        let mut cards = vec![card("Other", None), card("هجوم العمالقة", None)];
        rank_results("هجوم العمالقه", &mut cards);
        assert_eq!(names(&cards), ["هجوم العمالقة", "Other"]);
    }

    #[test]
    fn english_fallback_keeps_only_results_naming_the_title() {
        assert!(matches_title("The Dark Knight", "فيلم The Dark Knight 2008 مترجم"));
        assert!(matches_title("Attack on Titan", "انمي Attack on Titan الموسم الرابع"));
        assert!(matches_title("Naruto Shippuden", "Naruto"));
        assert!(!matches_title("Al Hayba", "Shingeki no Kyojin: The Final Season"));
        assert!(!matches_title("Al Hayba: The Movie", "Free! Movie 4: The Final Stroke"));
        // Filler words alone are no match.
        assert!(!matches_title("The Dark Knight", "The Office"));
    }

    #[test]
    fn latin_titles_lose_their_accents() {
        assert_eq!(plain_latin("Naruto Shippūden"), "Naruto Shippuden");
        assert_eq!(plain_latin("Pokémon"), "Pokemon");
    }
}

#[cfg(test)]
mod live_tests {
    #[tokio::test]
    #[ignore = "requires live providers"]
    async fn live_arabic_queries_fall_back_to_english_titles() {
        for (provider, query) in [("arabseed", "ناروتو"), ("topcinema", "فارس الظلام"), ("arabseed", "فارس الظلام"), ("akwam", "اكاديمية")] {
            let found = crate::scrape::search(query.to_owned(), Some(provider.to_owned()), None).await.expect("search runs");
            eprintln!("{provider} [{query}] -> {} {:?}", found.len(), found.iter().take(3).map(|card| card.name.clone()).collect::<Vec<_>>());
        }
    }

    /// Every provider × Arabic/English × single/multi-word, plus the typing
    /// variants (diacritics, tatweel, hamza/taa marbuta, odd spacing). Prints
    /// the raw provider answer and the `search` command's answer side by side.
    /// HTTP is the same on every platform (one desktop User-Agent, rustls), so
    /// this run stands for Windows, macOS, Linux, Android and iOS alike.
    #[tokio::test]
    #[ignore = "requires live providers"]
    async fn live_search_matrix_every_provider() {
        let queries = [
            "ناروتو", "هجوم العمالقة", "ون بيس", "فارس الظلام", "الهيبة", "باب الحارة",
            "naruto", "attack on titan", "one piece", "the dark knight", "breaking bad", "demon slayer",
            "نَارُوتُو", "الهيـــبة", "  ون   بيس  ", "هجوم العمالقه", "اكاديمية", "naruto ", "Attack  On Titan",
        ];
        let custom = std::env::var("SEARCH_QUERIES").ok();
        let queries: Vec<&str> = match &custom {
            Some(list) => list.split('|').collect(),
            None => queries.to_vec(),
        };
        let providers = std::env::var("SEARCH_PROVIDERS").unwrap_or_else(|_| "anime3rb,cno,topcinema,akwam,arabseed".into());
        for provider in providers.split(',') {
            let adapter = crate::providers::resolve(Some(provider)).expect("provider");
            for &query in &queries {
                let raw = adapter.search(super::clean(query)).await;
                let full = crate::scrape::search(query.to_owned(), Some(provider.to_owned()), None).await;
                let show = |result: &Result<Vec<crate::scrape::Card>, String>| match result {
                    Ok(cards) => format!("{} {:?}", cards.len(), cards.iter().take(5).map(|card| card.name.clone()).collect::<Vec<_>>()),
                    Err(error) => format!("ERR {}", error.chars().take(90).collect::<String>()),
                };
                eprintln!("MATRIX {provider} [{query}] raw={} | search={}", show(&raw), show(&full));
            }
        }
    }

    /// Anime3rb reuses one search session; repeated searches on it must keep
    /// answering (and stay under the site's rate limit).
    #[tokio::test]
    #[ignore = "requires live providers"]
    async fn live_anime3rb_session_reuse() {
        let adapter = crate::providers::resolve(Some("anime3rb")).expect("provider");
        for query in ["ون بيس", "naruto", "ون بيس", "هجوم العمالقة", "naruto"] {
            let found = adapter.search(query.to_owned()).await;
            eprintln!("REUSE [{query}] -> {:?}", found.map(|cards| cards.len()));
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    }
}
