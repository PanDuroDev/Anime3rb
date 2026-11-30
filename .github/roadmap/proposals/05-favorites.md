# Add an Anime Favorites feature

## Goal
Let users mark anime as Favorites and access a dedicated Favorites collection.

## User benefit
Makes it easy to keep a personal shortlist instead of repeatedly searching for the same titles.

## Proposed scope
- Add and remove Favorite actions in appropriate anime cards and the anime details page.
- Add a Favorites destination with loading, empty, and populated states.
- Persist Favorite entries through the shared local personal-library data layer.
- Keep Favorite state consistent when the same anime appears on multiple screens.

## Explicit non-goals
- Do not implement Watchlist or watched history.
- Do not add accounts or cross-device sync.
- Do not duplicate persistence logic inside individual components.

## Acceptance criteria
- [ ] A Favorite can be added and removed from supported entry points.
- [ ] The Favorites view reflects changes immediately and after app restart.
- [ ] Duplicate entries are prevented using stable anime identity.
- [ ] Missing poster/metadata fields do not break the list.
- [ ] Tests cover persistence and synchronization between views.

## Dependencies and coordination
Depends on the local personal-library data model PR. Coordinate navigation destination registration with the navigation PR.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing code before implementation.
- Keep this task on its own branch and do not include unrelated changes.
- Add regression tests for the behavior owned by this PR and report only checks actually run.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes the intended work; it does not implement the feature or change runtime behavior.
