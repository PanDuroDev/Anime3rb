## Goal
Create one small, versioned local data layer for user-owned anime lists and statuses.

## User benefit
Favorites and Watchlist can share a consistent storage contract instead of each screen creating its own persistence logic.

## Scope
- Define stable anime identity and a minimal library record.
- Provide typed read/add/update/remove operations.
- Version stored data and safely handle invalid or older records.
- Keep records on the current device.

## Out of scope
No Favorites/Watchlist UI, accounts, cloud sync, analytics, or migration of playback progress.

## Acceptance
Records survive restarts; invalid data does not crash startup; duplicate identities are handled consistently; storage is independent of React and scraper code; unit tests cover operations and migration.

**Dependencies:** foundation for Favorites and Watchlist. This PR defines storage only, not the features themselves.
