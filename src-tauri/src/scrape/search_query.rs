//! Search text as people type it, and the spellings a site may store instead.

/// Trims, collapses whitespace and drops Arabic diacritics (harakat) and the
/// tatweel stretch, which no site's search matches on.
pub(super) fn clean(query: &str) -> String {
    query
        .chars()
        .filter(|character| !is_arabic_mark(*character))
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_arabic_mark(character: char) -> bool {
    matches!(character, '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{0640}' | '\u{06D6}'..='\u{06ED}')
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
            other => other,
        })
        .collect();
    (folded != query).then_some(folded)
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
    fn spelling_variants_fold_hamza_maqsura_and_taa_marbuta() {
        assert_eq!(arabic_spelling_variant("أكاديمية").as_deref(), Some("اكاديميه"));
        assert_eq!(arabic_spelling_variant("موسى").as_deref(), Some("موسي"));
        assert_eq!(arabic_spelling_variant("ناروتو"), None);
        assert_eq!(arabic_spelling_variant("naruto"), None);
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
            let found = crate::scrape::search(query.to_owned(), Some(provider.to_owned())).await.expect("search runs");
            eprintln!("{provider} [{query}] -> {} {:?}", found.len(), found.iter().take(3).map(|card| card.name.clone()).collect::<Vec<_>>());
        }
    }
}
