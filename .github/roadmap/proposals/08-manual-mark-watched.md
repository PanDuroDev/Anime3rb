## Goal
Add a manual watched/unwatched action for episodes when automatic progress cannot represent what the user has done.

## User benefit
Users can mark an episode watched when they viewed it elsewhere or skipped to the next episode.

## Scope
- Add an accessible action on episode surfaces.
- Define how manual completion interacts with saved position and the current completion threshold.
- Keep episode indicators, History, and Continue Watching consistent.
- Store manual status without overwriting unrelated progress data.

## Out of scope
No bulk season actions, progress-system rewrite, global threshold change, or remote sync.

## Acceptance
The status can be set and reversed, survives restart, updates related views consistently, and does not unexpectedly seek or autoplay. Tests cover interactions with existing progress.

**Dependency:** coordinate with watched history and use one episode-status source of truth.
