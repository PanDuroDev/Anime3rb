# Add subtitle and closed-caption support to the player

## Goal
Support selectable subtitles/captions for episodes when subtitle tracks are actually provided by the upstream source.

## User benefit
Improves accessibility and makes episodes understandable to viewers who need captions or another supported subtitle language.

## Proposed scope
- Inspect the source response format and establish how subtitle tracks are represented, if available.
- Expose valid subtitle tracks to the player and provide an Off/language selection control.
- Render supported external or native text tracks using platform-compatible video APIs.
- Handle track loading failures and remember the user's preferred subtitle choice where appropriate.

## Explicit non-goals
- Do not scrape or host subtitle files from unverified sources.
- Do not claim subtitles are available when the provider returns no track.
- Do not add automatic machine translation or generate subtitle content.
- Do not bundle copyrighted subtitle files.

## Acceptance criteria
- [ ] The player lists only validated tracks supplied by a supported source.
- [ ] Users can switch tracks and turn subtitles off without restarting playback.
- [ ] Track selection works with the supported Windows and Android WebViews or clearly reports platform limitations.
- [ ] Invalid URLs, missing tracks, and failed track loads are handled safely.
- [ ] Tests cover track parsing, selection state, and no-subtitle responses.

## Dependencies and coordination
First verify the current upstream source contract. If sources do not expose subtitle tracks, the implementation must stop at a documented provider-capability result rather than inventing a track API.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing source/provider capabilities before implementation.
- Keep this task isolated; do not include unrelated player or catalog changes.
- Add focused tests and report the exact platforms and checks validated.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes intended work and does not change application behavior.
