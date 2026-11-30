# Refactor Player.tsx into focused components and hooks

## Goal
Break the large Player implementation into cohesive media, controls, menus, settings, and overlay modules without changing playback behavior.

## User benefit
Reduces regression risk and makes future additions such as subtitles, speed, Auto Next, and Auto Skip easier to review.

## Proposed scope
- Identify clear internal boundaries for source/media lifecycle, playback controls, quality/settings menus, skip overlays, and auxiliary display modes.
- Extract small hooks/components with explicit typed interfaces.
- Keep one owner for active video element identity, event cleanup, and source-fallback state.
- Preserve accessibility labels, keyboard/touch controls, player settings persistence, and platform guards.

## Explicit non-goals
- Do not add new player features in this refactor.
- Do not change source ranking, Premium filtering, or expired-link recovery.
- Do not redesign the player or rename public APIs without need.

## Acceptance criteria
- [ ] Player behavior remains functionally equivalent before and after extraction.
- [ ] Media event listeners and timers are cleaned up correctly.
- [ ] No duplicated source/quality/skip logic is introduced.
- [ ] Existing focused player tests continue to pass and new boundary tests are added where useful.
- [ ] The refactor is split further if one PR cannot remain reviewable.

## Dependencies and coordination
Coordinate with all player feature PRs. Prefer to stabilize the player event lifecycle first; avoid concurrent edits to the same Player.tsx sections.

## Work constraints
- Read the current module boundaries and all open PRs before implementation.
- Preserve behavior; this is not permission for broad cleanup or redesign.
- Avoid concurrent ownership of the same large source file.
- Add or adapt automated tests and report the exact executed checks.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It describes intended work and does not implement it.
