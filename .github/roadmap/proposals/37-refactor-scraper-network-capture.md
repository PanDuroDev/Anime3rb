# Extract scraper networking and source capture from scrape.rs

## Goal
Separate HTTP client/session management and WebView source-capture lifecycle from pure parsing code.

## User benefit
Makes request timeouts, retries, loopback capture, and temporary-resource cleanup easier to reason about and test.

## Scope
- Extract HTTP request execution and shared client responsibilities.
- Extract WebView capture/loopback receiver orchestration into focused modules.
- Preserve URL allowlists, response-size limits, CORS handling, timeout/cancellation rules, and cleanup behavior.
- Keep Tauri command and frontend data contracts stable.

## Out of scope
No parser/normalizer redesign, source ranking, Premium-policy changes, or new provider integration.

## Acceptance criteria
- Networking and capture are isolated from pure parsing.
- Listeners, WebViews, and tasks are cleaned up on all exits.
- Security and time limits remain enforced.
- Tests cover timeout, rejection, and cleanup paths.
- Frontend calls remain compatible.

## Dependencies
**Dependency:** this PR is stacked on #112. Merge the parsing extraction first; this branch starts from its head and reuses its typed parsing API without duplicating those changes.

## PR type
Implementation. This document is the implementation brief; the code changes and verification belong in this PR.

## Implementation notes

- `src-tauri/src/scrape/network.rs` owns the shared scraper client, provider-specific HTTP clients, request execution, and retry/rate-limit policies.
- `src-tauri/src/scrape/capture.rs` owns the loopback receiver, WebView lifecycle, cancellation, and temporary-resource cleanup.
- Parsing and URL validation remain in the typed modules introduced by #112; capture receives those existing parser and URL-validator functions rather than duplicating them.
- Image response-size and MIME checks remain at the command boundary, and the Tauri command/frontend payload types remain unchanged.
- Networking tests exercise timeout/retry and upstream rejection through a local HTTP test server; capture tests cover invalid requests, valid source delivery, timeout, and listener cancellation/cleanup.
