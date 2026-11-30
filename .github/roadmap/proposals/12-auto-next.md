# Add configurable Auto Next playback

## Goal
Automatically start the next episode after the current episode ends when the user has enabled Auto Next.

## User benefit
Removes the need to manually return to the episode list after every episode while preserving user control through a persistent setting.

## Proposed scope
- Detect a genuine ended event for the active episode and resolve the next episode from the current anime episode order.
- Add an Auto Next enable/disable preference to the dedicated Settings page.
- Prevent stale media events, source retries, or replaced video elements from triggering the wrong episode.
- Define safe behavior for the final episode, missing next episode data, and user navigation away from the player.

## Explicit non-goals
- Do not implement Auto Skip.
- Do not start the next episode when Auto Next is disabled.
- Do not bypass source failure handling or alter quality selection.
- Do not infer episode order from display titles when stable episode metadata is available.

## Acceptance criteria
- [ ] With Auto Next enabled, the next valid episode starts once after the active episode completes.
- [ ] With the setting disabled, playback ends normally.
- [ ] The final episode does not navigate to an invalid destination.
- [ ] A stale ended event cannot start an episode after the user has changed anime/episode.
- [ ] The preference persists and is editable in Settings.
- [ ] Tests cover enabled, disabled, final-episode, and stale-event cases.

## Dependencies and coordination
Depends on the dedicated Settings page and its preference store. Coordinate with the player event lifecycle and episode-navigation code; do not combine with Auto Skip.

## Work constraints
- Inspect current settings, player, source-provider contracts, open PRs, and merged work before implementation.
- Keep this task isolated and do not add unrelated player controls.
- Add focused tests and verify supported Windows/Android behavior where applicable.
- Report capability limitations honestly; do not leave inert controls in the UI.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No application behavior or source code is changed by this document.
