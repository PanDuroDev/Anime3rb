## Goal
Move Anime details and Watch page composition out of App.tsx while keeping their data and player boundaries explicit.

## User benefit
Makes episode navigation and detail-page behavior easier to maintain without keeping all screen logic in the app entry component.

## Scope
- Extract Anime and Watch into dedicated screen modules.
- Define clear contracts for selected episode, Previous/Next navigation, and Player rendering.
- Preserve player lifecycle and cleanup when changing episodes or leaving Watch.
- Add tests for screen state and episode navigation boundaries.

## Out of scope
No Player internals refactor, new metadata/player features, or navigation/URL semantics changes.

## Acceptance
App.tsx no longer contains the extracted screens; Previous/Next and episode selection behave as before; player listeners/resources do not leak; loading/error/empty states remain intact; tests cover navigation boundaries.

**Merge order:** after the catalog-screen extraction and in coordination with the navigation proposal to avoid overlapping App.tsx changes.
