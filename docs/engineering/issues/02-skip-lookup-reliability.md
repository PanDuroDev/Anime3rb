## Problem
The player previously marked an episode's skip lookup as attempted before confirming that the AniList/AniSkip request succeeded. A temporary failure could therefore leave that episode without skip markers for the rest of the playback session. The Rust flow also resolved the AniList MAL ID for every episode instead of reusing a successful mapping.

## Implementation in this PR
- Distinguish valid no-data responses from provider/transport failures. AniList responses without a MAL mapping and AniSkip `found: false` or HTTP 404 for a duration probe are valid no-data results; malformed responses, rate limits, server errors and transport failures remain errors.
- Require AniSkip's `found` flag and `results` array to agree. Validate that every result uses a supported skip type and has a finite, non-negative, increasing interval.
- Retry transient provider failures up to three attempts with bounded backoff in Rust. Bound HTTP connection and total request time, and add one bounded player retry for a rejected Tauri command.
- Try neighbouring episode lengths after a valid no-data response, including AniSkip's HTTP 404 response for a duration that has no matching records.
- Cache successful anime-to-MAL ID mappings for 24 hours, with a 128-entry capacity and expired/oldest-entry eviction.
- Mark a player episode lookup complete only after a successful response, including a valid empty response. Track requests by episode URL, anime title, episode number and media duration to avoid duplicate/stale requests.
- Cancel pending player retry timers on episode changes without leaving unresolved retry promises.
- Keep a manual live-provider integration check ignored by default so ordinary Rust tests remain deterministic.

## Affected area
- `src/components/Player.tsx`
- `src/lib/api.ts`
- `src-tauri/src/skips.rs`

## Validation
Deterministic Rust tests cover valid no-data responses, AniSkip 404 handling, malformed/inconsistent provider responses, supported skip types and interval bounds, transient HTTP retry classification, retry success/exhaustion, permanent errors, MAL-ID cache hits/expiry/eviction/capacity and invalid episode lengths. The live AniList/AniSkip check remains available as an ignored manual test.

The Windows pull-request workflow runs `cargo test --manifest-path src-tauri/Cargo.toml --lib` as its deterministic Rust test step, alongside an explicit frontend type-check and Content Security Policy validation before packaging. The Tauri build also runs `npm run build` before producing the installer. Android CI validates the Content Security Policy and compiles the app for its target architectures.
