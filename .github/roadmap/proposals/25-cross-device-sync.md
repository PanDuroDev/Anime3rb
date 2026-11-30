# Synchronize user library and viewing progress across devices

## Goal
Offer opt-in synchronization for Favorites, Watchlist, watched history, and viewing progress across signed-in devices.

## User benefit
Lets users move between desktop and Android without losing their personal library or playback position.

## Proposed scope
- Define a versioned sync schema and server-side authorization for each user's data.
- Synchronize only explicitly selected data categories, with local data remaining usable offline.
- Define conflict resolution for simultaneous progress updates and list changes.
- Expose sync status, last successful sync, retry, and opt-out controls.

## Explicit non-goals
- Do not sync data anonymously or without consent.
- Do not upload video files or cache source URLs.
- Do not add unrelated telemetry or public user profiles.
- Do not overwrite local data silently when a conflict occurs.

## Acceptance criteria
- [ ] Only the authenticated owner can read or modify their synchronized records.
- [ ] Users can opt out and continue using local data.
- [ ] Concurrent updates follow a documented deterministic conflict policy.
- [ ] Network failures do not erase local state.
- [ ] Tests cover authorization, offline retry, conflicts, and schema migration.

## Dependencies and coordination
Depends on approved account authentication and backend infrastructure. Coordinate data contracts with local library, history, and progress stores; do not duplicate their local persistence logic.

## Work constraints
- Inspect current data ownership, platform capabilities, open PRs, and relevant provider documentation.
- Treat user activity, account credentials, and viewing history as sensitive data.
- Do not introduce a remote service, background process, or permission without an explicit product/security design.
- Add tests for offline and failure states, not only the happy path.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No runtime implementation is included.
