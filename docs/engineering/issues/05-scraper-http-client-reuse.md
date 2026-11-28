## Problem
The shared Rust `get()` helper constructs a new `reqwest::Client` for every call. Search and image-proxy paths also build short-lived clients. This prevents the main Anime3rb scraper requests from consistently reusing a connection pool.

## Impact
Repeated home, catalog, anime and player-page requests lose connection-pooling benefits and repeatedly initialize client configuration. This adds avoidable connection overhead and makes shared timeout/header policy harder to maintain.

## Affected area
- `src-tauri/src/scrape.rs`
- `get()` helper
- Search and image proxy commands

## Expected outcome
Requests to the primary Anime3rb service should share a configured client and connection pool. Provider-specific clients may remain separate when they need distinct user agents, timeouts, headers or rate limits.

## Completion criteria
- The main scraper client is initialized once and reused by the primary site requests.
- Existing timeout, user-agent, referer and language behavior is preserved.
- Provider-specific client policies remain explicit rather than being forced into one global configuration.
- Tests or inspection confirm the helper no longer creates a client per request.

## Validation to perform
Build Windows and Android targets and exercise home, search, anime, episode and image-loading flows. Check that provider-specific requests retain their required headers and timeout behavior.

---

**Tracking only:** this file records the problem and expected outcome. It does not modify HTTP client construction.