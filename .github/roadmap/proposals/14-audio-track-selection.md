# Add audio-track selection when sources expose multiple tracks

## Goal
Allow users to select among multiple audio tracks when the current media source and target WebView actually expose them.

## User benefit
Supports alternate language or audio options without forcing users to change the entire video source.

## Proposed scope
- Investigate actual audio-track availability in the current HTML media pipeline and supported Windows/Android WebViews.
- Expose a track selector only when multiple valid tracks are available.
- Preserve the active track when technically possible across quality/source changes.
- Provide an explicit, understandable unavailable state when the runtime or source does not support selection.

## Explicit non-goals
- Do not claim every episode has multiple audio tracks.
- Do not scrape undocumented track endpoints or modify media streams.
- Do not add subtitle support in this PR.
- Do not build a selector that has no effect on the active playback.

## Acceptance criteria
- [ ] The selector appears only when more than one usable track is exposed.
- [ ] Changing tracks changes the actual audio output in supported runtimes.
- [ ] Unsupported platforms and single-track sources show no misleading control.
- [ ] Changing quality does not silently select an unrelated track.
- [ ] Tests cover track discovery and selection-state fallback.

## Dependencies and coordination
Verify provider and WebView capabilities before implementation. This is independent of the subtitle PR but shares player UI surfaces; coordinate file ownership.

## Work constraints
- Inspect current settings, player, source-provider contracts, open PRs, and merged work before implementation.
- Keep this task isolated and do not add unrelated player controls.
- Add focused tests and verify supported Windows/Android behavior where applicable.
- Report capability limitations honestly; do not leave inert controls in the UI.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No application behavior or source code is changed by this document.
