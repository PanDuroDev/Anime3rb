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

## Implemented contract

- The module src/lib/personal-library.ts owns the pure data model and storage adapter. It has no React, Tauri command, or scraper dependencies.
- Anime identity is the normalized HTTPS Anime3rb title URL. Host aliases, slug casing, query strings, and fragments map to the same record.
- A record can belong to both favorites and watchlist; duplicate adds merge memberships instead of creating another record.
- The version-1 payload is stored under a3:personal-library in device-local localStorage.
- Version-0 records are migrated on read. Malformed records are ignored safely, and data from a newer unknown schema is left untouched and made read-only.
- The file src/lib/personal-library.test.ts covers stable identity, duplicate handling, persistence across store instances, updates, removal, migration, invalid input, and forward-version protection.

No Favorites or Watchlist screens are introduced here; those remain consumers of this shared contract.
