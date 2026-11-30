## Goal
Let users export a local backup of their personal app data and restore it later.

## User benefit
Protects Favorites, Watchlist, viewing progress, history, and preferences when reinstalling the app or moving devices.

## Scope
- Define a versioned backup format for supported user-owned data.
- Export to a user-selected local file.
- Validate imports and show a confirmation/summary before changing stored data.
- Define merge and replace behavior explicitly, with rollback on failure.

## Out of scope
No cloud backup, credentials/session tokens, video files, temporary source URLs, or silent destructive imports.

## Acceptance
Valid backups round-trip; malformed/unsupported files leave current data unchanged; the user chooses the documented merge/replace policy; tests cover schema versions, duplicates, size limits, and failure rollback.

**Dependencies:** use the approved local library, progress, and settings data contracts. Independent of cloud accounts/sync.
