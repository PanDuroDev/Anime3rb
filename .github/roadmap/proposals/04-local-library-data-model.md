# Introduce a local personal-library data layer

## Goal
Create a small, versioned local data model for user-owned anime lists and statuses.

## User benefit
Provides one consistent persistence boundary for Favorites, Watchlist, and later library features without coupling each screen to ad-hoc localStorage keys.

## Proposed scope
- Define stable anime identity and normalized library records.
- Provide typed add, remove, update, and list operations with safe error handling.
- Version the stored schema and handle missing or malformed saved data safely.
- Keep the first iteration local to the current device.

## Explicit non-goals
- Do not add Favorites or Watchlist screens in this PR.
- Do not add accounts, remote sync, analytics, or cloud storage.
- Do not migrate playback progress into this store unless a separate reviewed change requires it.

## Acceptance criteria
- [ ] Library records survive app restarts on the same device.
- [ ] Malformed or older stored data does not crash app startup.
- [ ] Operations are deterministic and covered by unit tests.
- [ ] The storage API is independent of React components and scraper implementation.
- [ ] The data format leaves room for separate Favorite and Watchlist statuses.

## Dependencies and coordination
Foundation for the Favorites and Watchlist PRs. Keep this PR limited to the persistence contract.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing code before implementation.
- Keep this task on its own branch and do not include unrelated changes.
- Add regression tests for the behavior owned by this PR and report only checks actually run.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes the intended work; it does not implement the feature or change runtime behavior.
