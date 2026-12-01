## Goal
Start the next episode automatically after the active episode ends, but only when the user enables Auto Next.

## User benefit
Removes the need to manually select every next episode while keeping automatic progression under user control.

## Scope
- Use the active episode's verified next-episode relationship.
- Add an Auto Next preference to the dedicated Settings page.
- Accept the ended event only from the current media element and episode.
- Handle the final episode, missing next data, and navigation away from playback safely.

## Out of scope
No Auto Skip, changes to source fallback, quality selection, or guessing episode order from display titles.

## Acceptance
Enabled mode advances once to the correct next episode; disabled mode ends normally; the final episode stays put; stale events cannot advance a changed episode; preference persists; tests cover these cases.

**Implementation:** the persistent Auto Next setting and guarded end-of-media advancement are implemented in this PR.
