# Allow users to mark episodes as watched manually

## Goal
Add an explicit watched/unwatched action for episodes when automatic playback progress is unavailable or inaccurate.

## User benefit
Users can keep their episode status accurate even when they watched elsewhere or skipped an episode.

## Proposed scope
- Add an accessible Mark as watched / Mark as unwatched action to episode surfaces.
- Define how manual completion interacts with saved playback position and the completion threshold.
- Update relevant episode indicators, History, and Continue Watching consistently.
- Persist the manual status locally without overwriting unrelated progress fields.

## Explicit non-goals
- Do not add bulk season-level actions in the first iteration.
- Do not redesign progress tracking or change the existing completion threshold globally.
- Do not add remote synchronization.

## Acceptance criteria
- [ ] Users can mark an episode watched and reverse that action.
- [ ] Manual status is preserved after restart.
- [ ] Continue Watching and History reflect the agreed completion state consistently.
- [ ] Manual status does not unexpectedly seek or autoplay the episode.
- [ ] Tests cover manual status, reversal, and interaction with saved progress.

## Dependencies and coordination
Coordinate with the watched-history PR and use one documented episode-status model. Do not build a second competing completion store.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing source/provider capabilities before implementation.
- Keep this task isolated; do not include unrelated player or catalog changes.
- Add focused tests and report the exact platforms and checks validated.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes intended work and does not change application behavior.
