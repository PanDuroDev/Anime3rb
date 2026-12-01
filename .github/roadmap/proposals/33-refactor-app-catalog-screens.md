## Goal
Move Home, Search, and Browse screen logic out of App.tsx into focused screen modules.

## User benefit
Reduces coupling in the app entry component and makes catalog screens easier to test and change independently.

## Scope
- Extract each screen into a dedicated module with explicit inputs and callbacks.
- Keep top-level navigation ownership in App.tsx.
- Preserve existing UI, pagination, loading/error/empty states, and request behavior.
- Add focused tests at the new screen boundaries.

## Out of scope
No filters, sorting, redesign, scraper changes, or navigation behavior changes.

## Acceptance
App.tsx composes rather than implements these screens; behavior is unchanged; request-lifecycle fixes remain intact; tests cover screen states and navigation callbacks; no unrelated formatting is included.

**Merge order:** preferably after the Search/Browse request-lifecycle fix. Coordinate shared App.tsx edits with the navigation work.
