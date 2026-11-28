## Problem
The player marks an episode's skip lookup as attempted before confirming that the AniList/AniSkip request succeeded. If the request fails transiently, the current playback session can remain without skip markers. The Rust flow also resolves the AniList MAL ID for every episode instead of reusing a successful mapping.

## Impact
Temporary network failures can make OP/ED skip markers disappear for the remainder of an episode, while repeated lookups add unnecessary upstream requests and latency.

## Affected area
- `src/components/Player.tsx`
- `src/lib/api.ts`
- `src-tauri/src/skips.rs`

## Expected outcome
A temporary transport, rate-limit or upstream server failure should not be treated as a successful empty result. Successful anime-to-MAL mappings should be reused for a bounded period. A retry must stop when the user changes episodes or the player is disposed.

## Completion criteria
- Transient errors can be retried with bounded attempts and backoff.
- A valid no-data response remains distinguishable from a failed request.
- Successful MAL-ID mappings are cached with a bounded lifetime and size.
- Stale responses cannot update the next episode's skip markers.
- Retry timers and in-flight state are cleaned up on episode changes.

## Validation to perform
Use deterministic tests for success, no data, transport failure, retry exhaustion, cache hit/expiry and episode changes. Keep live-provider checks outside ordinary unit tests.

---

**Tracking only:** this file records the problem and expected outcome. It does not change player behavior or Rust request logic.