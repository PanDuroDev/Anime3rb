## Problem
The Rust `home()` command fetches catalog pages 1, 2 and 3 sequentially. Each page waits for the previous request to finish. Errors are converted to empty lists with `unwrap_or_default()`, so failed pages are silently omitted from the home feed.

## Impact
Home-page loading takes longer than necessary because the requests are independent. When one catalog page fails, the UI can look like it returned a complete but shorter feed, making upstream problems difficult to diagnose.

## Affected area
- `src-tauri/src/scrape.rs`
- `home()` and `browse_page()`
- Home feed response and diagnostics

## Expected outcome
Independent catalog pages should be fetched concurrently with a bounded strategy. Successful pages should remain available when another page fails, while partial failures should be observable through a deliberate diagnostic or error-reporting mechanism. A valid empty page must remain distinguishable from a failed request.

## Completion criteria
- Catalog page requests no longer run in a serial loop.
- Partial success preserves the data from successful pages.
- A failed page is not silently represented as a valid empty page.
- Total failure produces a useful error when no usable home data remains.
- Error reporting does not expose sensitive data or break the existing `Home` response unexpectedly.

## Validation to perform
Use deterministic tests for all-pages success, one-page failure, multiple failures, empty valid pages and total failure. Exercise the home page under delayed and failed upstream responses.

---

**Tracking only:** this file records the problem and expected outcome. It does not change home loading.