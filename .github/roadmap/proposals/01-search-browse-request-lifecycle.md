## Problem
Search and Browse keep request state locally. A failed request can leave an old error visible, and a slower earlier request can overwrite results from a newer query or page.

## User benefit
Users see results for the request they actually made and can retry temporary failures.

## Scope
- Reset loading, result, and error state when a new query/page starts.
- Ignore stale responses using a request identity or cancellation mechanism.
- Add retry to recoverable failures.
- Keep loading, empty-result, and error states distinct.

## Out of scope
No scraper changes, ranking changes, filters, sorting, or visual redesign.

## Acceptance
- A successful request clears a previous error.
- Older requests cannot replace the newest results.
- Retry repeats the current query/page.
- Tests cover out-of-order completion and failure followed by success.

**Implementation:** this PR now applies the lifecycle guard and retry behavior to Search and Browse, with regression tests for stale responses, retry recovery, and cancellation.
