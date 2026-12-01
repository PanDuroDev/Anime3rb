## Goal
Let users save anime to a Favorites collection and remove them later.

## User benefit
Provides a short list of titles the user especially likes, separate from episodes currently in progress.

## Scope
- Add/remove Favorite actions on anime cards and the anime details page.
- Add a Favorites destination with loading, empty, and populated states.
- Persist through the shared personal-library data layer.
- Keep the Favorite state consistent wherever the same anime appears.

## Out of scope
No Watchlist UI, watched history, accounts, cloud sync, or component-specific storage.

## Acceptance
Add/remove works from supported screens; the list updates immediately and after restart; duplicates are prevented using stable identity; missing poster/metadata is handled; tests cover persistence and cross-screen consistency.

**Implemented in PR #81:** the shared versioned local personal-library store and Favorites UI are delivered together in this change.
