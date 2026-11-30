# Introduce an internationalization foundation

## Goal
Move user-facing UI text into a consistent localization layer with typed keys and locale selection.

## User benefit
Makes future translations maintainable and avoids scattered hard-coded strings across screens and the player.

## Proposed scope
- Choose a lightweight localization approach compatible with React and Tauri.
- Define locale resources and a typed translation API for application and player UI.
- Add locale detection and a safe fallback locale.
- Ensure dynamic messages, plural forms, dates, and accessibility labels use the localization layer.

## Explicit non-goals
- Do not translate every string in this PR.
- Do not add machine translation at runtime.
- Do not change layout direction or redesign the UI in this foundation PR.

## Acceptance criteria
- [ ] Existing visible strings can be migrated incrementally without changing behavior.
- [ ] Missing translation keys fall back predictably.
- [ ] Dynamic strings and accessibility labels can be localized.
- [ ] Tests cover key lookup and fallback behavior.
- [ ] No user-facing screen shows raw localization keys.

## Dependencies and coordination
Foundation for the Arabic and RTL localization PR. Coordinate with the Settings page so locale selection has one persisted source of truth.

## Work constraints
- Inspect the current data formats, build workflow, and open PRs before implementation.
- Preserve user data and backward compatibility where applicable.
- Never commit secrets or claim validation without successful checks.
- Keep this work isolated from unrelated platform or UI changes.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document contains no implementation.
