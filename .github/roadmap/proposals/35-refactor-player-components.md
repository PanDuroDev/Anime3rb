# Extract player media lifecycle and source management

## Goal
Make the media/source lifecycle a clearly owned module or hook before extracting secondary Player UI.

## User benefit
Reduces risk around active video identity, source switching, retries, progress resume, and stale media events.

## Scope
- Identify and extract the active media element/source lifecycle behind a small typed interface.
- Keep one owner for source selection, fallback/refresh state, playback intent, resume position, and event cleanup.
- Preserve existing stale-event guards, buffering policy, progress checkpoints, and Premium-source rules.
- Add focused tests around source replacement and lifecycle cleanup.

## Out of scope
No new player controls, settings-page work, visual redesign, skip-provider changes, or quality-ranking changes.

## Acceptance criteria
- Source changes preserve current behavior.
- Stale events cannot mutate the active episode.
- Listeners and timers are cleaned up.
- Fallback and resume policies remain unchanged.
- Existing player checks pass.

## Scope limit
This is the first behavior-preserving extraction only. Extracting control UI or overlays should be proposed separately after this boundary is stable.

## Implementation
- Extracted episode loading, source selection and fallback, URL refresh, playback intent, resume position, progress checkpoints, and media event/timer cleanup into `src/lib/use-player-media-lifecycle.ts`.
- Kept `Player.tsx` responsible for presentation and non-media interactions, with a small typed lifecycle interface.
- Preserved the existing stale-event guards, free/Premium source filtering, Android-aware source ordering, retry policy, buffering timeout, and progress-save behavior.
- Added focused component tests for source replacement, playback-position restoration, fatal-source fallback, stale media events, listener cleanup, and stalled-timer cleanup.

## Scope
No new controls, settings, visual redesign, provider changes, or quality-ranking changes are included.
