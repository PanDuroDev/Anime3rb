# Add manual retry for Home, Anime, and Watch loading failures

## Problem

Home, Anime details, and Watch could show a loading error without a retry action. The user had to navigate away or restart the app to try loading the same content again.

## Implementation

- Reuse the shared accessible Retry action and `createLatestRequest` lifecycle controller introduced by #77.
- Add manual retry to Home catalog loading, Anime details, and Watch episode data.
- Return each affected screen to its loading skeleton immediately when Retry starts, clearing the previous error.
- Keep the local Continue watching rail outside the remote catalog state so it remains usable during Home failures and retries.
- Route Anime details and Watch through one guarded anime-data hook. It ignores stale attempts and stale filler-classification completions while keeping classifications non-blocking.
- Keep invalid episode states distinct from network/loading errors; an unavailable episode remains “Episode not found”.

## Tests

- Extend the #77 request-lifecycle suite with failure-followed-by-success and overlapping-request coverage for Home, Anime details, and Watch.
- Add React integration tests that navigate through each screen, trigger Retry, and verify the recovered UI. The Home test also confirms Continue watching remains available during catalog failure and recovery.
- The CI build runs both the request-lifecycle suite and React component tests, followed by type-checking and the platform builds.

## Out of scope

No automatic retry loop, scraper/provider changes, source fallback changes, Search/Browse reimplementation, or page redesign.
