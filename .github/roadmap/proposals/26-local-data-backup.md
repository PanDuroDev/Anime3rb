# Add local data export and import

## Goal
Allow users to create and restore a local backup of personal app data.

## User benefit
Protects Favorites, Watchlist, viewing progress, history, and preferences when reinstalling the app or moving to another device.

## Proposed scope
- Define a versioned, documented backup format for supported user-owned records.
- Add an explicit export action that writes a user-selected backup file.
- Add an import flow with validation, preview/confirmation, and safe handling of malformed or older backups.
- Define merge-versus-replace behavior so importing never silently destroys existing data.

## Explicit non-goals
- Do not upload backups to a cloud service.
- Do not include credentials, session tokens, video files, or temporary source URLs.
- Do not implement automatic cross-device sync.
- Do not silently import a file without user confirmation.

## Acceptance criteria
- [ ] A valid backup can be exported and imported on supported platforms.
- [ ] Import validates schema and size before modifying stored data.
- [ ] The user can choose a documented merge or replace policy.
- [ ] Invalid or unsupported backups leave current data unchanged.
- [ ] Tests cover schema versions, malformed files, duplicate records, and rollback on failure.

## Dependencies and coordination
Use the local library, progress, and settings data contracts. Keep this separate from account authentication and cloud sync.

## Work constraints
- Inspect the current data formats, build workflow, and open PRs before implementation.
- Preserve user data and backward compatibility where applicable.
- Never commit secrets or claim validation without successful checks.
- Keep this work isolated from unrelated platform or UI changes.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document contains no implementation.
