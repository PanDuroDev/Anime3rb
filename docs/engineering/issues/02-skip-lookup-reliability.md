## Problem
The player previously marked an episode's skip lookup as attempted before confirming that the AniList/AniSkip request succeeded. A temporary failure could therefore leave that episode without skip markers for the rest of the playback session. The Rust flow also resolved the AniList MAL ID for every episode instead of reusing a successful mapping.

## Implementation in this PR
- Distinguish valid no-data responses from provider/transport failures. AniList responses without a MAL mapping and AniSkip `found: false` are successful empty results; malformed responses, rate limits, server errors and transport failures return errors.
- Retry transient provider failures with bounded backoff in Rust. The player adds one bounded retry for a rejected Tauri command.
- Cache successful anime-to-MAL ID mappings for 24 hours, with a 128-entry capacity and expired/oldest-entry eviction.
- Mark a player episode's lookup complete only after a successful response, including a valid empty response.
- Cancel pending player retry timers on episode changes and reject responses from an inactive episode.
- Keep a manual live-provider integration check ignored by default so ordinary Rust tests remain deterministic.

## Affected area
- `src/components/Player.tsx`
- `src/lib/api.ts`
- `src-tauri/src/skips.rs`

## Validation
Deterministic Rust tests cover valid no-data responses, malformed responses, transient retry success, retry exhaustion, non-retryable errors, MAL-ID cache hits/expiry/capacity and invalid episode lengths. The live AniList/AniSkip check remains available as an ignored manual test.

The Windows pull-request workflow runs `cargo test --manifest-path src-tauri/Cargo.toml --lib` after the Tauri build, in addition to compiling the frontend and native application.
