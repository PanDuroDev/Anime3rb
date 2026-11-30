# Fix search and browse request lifecycle

## Goal
Make Search and Browse reliable when users type quickly, switch pages, or retry after a failed request.

## User benefit
Prevents an older response or stale error from hiding newer valid results, and gives users a clear way to recover from temporary failures.

## Proposed scope
- Reset loading and error state for every new request.
- Ignore stale responses using a request generation token or an appropriate cancellation strategy.
- Add a retry action for recoverable Search and Browse failures.
- Keep empty-result, loading, and error states distinct.

## Explicit non-goals
- Do not change scraper/provider behavior or search ranking.
- Do not redesign the catalog UI.
- Do not add filters or sorting in this PR.

## Acceptance criteria
- [ ] A failed request followed by a successful request displays the new results and clears the old error.
- [ ] Rapid query changes never let an older response replace the latest results.
- [ ] Rapid page changes never render results for the wrong page.
- [ ] Retry repeats the active query/page and exposes loading and failure states accessibly.
- [ ] Regression tests cover out-of-order responses and failure-then-success.

## Dependencies and coordination
None. Re-check the current SearchView, BrowseView, and shared ErrorState before implementation.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing code before implementation.
- Keep this task on its own branch and do not include unrelated changes.
- Add regression tests for the behavior owned by this PR and report only checks actually run.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes the intended work; it does not implement the feature or change runtime behavior.
