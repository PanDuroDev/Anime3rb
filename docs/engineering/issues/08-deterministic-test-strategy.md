## Problem
Several Rust tests call live third-party services instead of testing local parsing and transformation logic with fixtures. Examples include the Anime3rb scraper smoke test and the AniList/AniSkip skip-marker test. The build workflow currently focuses on packaging and does not run a deterministic Rust test suite. The frontend package scripts also do not define dedicated test or lint commands.

## Impact
Tests can fail because of network outages, rate limits, provider changes or unavailable test records even when local code is correct. At the same time, important local logic may not be exercised automatically on pull requests.

## Affected area
- `src-tauri/src/scrape.rs` tests
- `src-tauri/src/skips.rs` tests
- `.github/workflows/build.yml`
- `package.json` and frontend test setup

## Expected outcome
Ordinary CI should run deterministic tests that do not require live provider availability. Live smoke tests should be opt-in integration checks, clearly separated from unit tests. Frontend type-check/build and any chosen lint/test commands should have an explicit, documented CI role.

## Completion criteria
- Parser and transformation tests use fixed local fixtures or mocked responses.
- Tests requiring Anime3rb, AniList, AniSkip or artwork providers are separated as integration tests.
- CI runs the deterministic Rust suite on pull requests.
- Frontend test/lint tooling is selected intentionally and wired into CI where appropriate.
- A provider outage does not make the core unit-test job fail.

## Validation to perform
Run the deterministic suite with network access disabled. Verify integration tests can be run separately and clearly report skipped or unavailable upstream services.

---

**Tracking only:** this file records the problem and expected outcome. It does not add tests, test dependencies or CI jobs.