# Verify and add support for provider-supplied subtitles

## Goal
Determine whether the current episode source exposes usable subtitle tracks, then support those tracks only when they are actually available.

## User benefit
Subtitles improve accessibility and help viewers follow dialogue when the source provides them.

## Scope
- Inspect the upstream response and supported Windows/Android WebView behavior first.
- If valid subtitle tracks are available, expose Off/language selection and load the selected track.
- Validate track URLs and handle missing/failed track loads.
- Persist the user's preferred language only when a compatible track is available.

## Out of scope
No subtitle scraping from unrelated sites, generated translations, bundled subtitle files, or fake controls when no track exists.

## Acceptance criteria
- Only provider-supplied validated tracks are shown.
- Selection works on verified platforms.
- No-track responses remain clean.
- Tests cover parsing and failure states.

## Capability gate
If no reliable subtitle track is exposed, document the blocker and do not add a non-functional selector.

## PR type
Planning/feasibility proposal only. No player UI or playback behavior is changed.