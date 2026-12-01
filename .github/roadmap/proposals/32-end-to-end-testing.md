## Goal
Automate a small set of critical user journeys across app screens using deterministic test data.

## User benefit
Catches integration failures that isolated unit/component tests cannot detect.

## Scope
- Verify an E2E approach compatible with Tauri and the actual CI runners.
- Cover launch, Search/Browse, anime details, opening an episode, and returning/back.
- Use fixtures or mocked upstream responses, not live production scraping.
- Preserve useful logs/screenshots or other diagnostics on failure.

## Out of scope
No reliance on live Anime3rb/Vid3rb availability, external production video streams, or replacement of unit/component tests.

## Acceptance
Core navigation journeys run repeatably; at least one failure/recovery path is covered; failures identify the broken action; the report distinguishes mocked WebView behavior from real native-device coverage.

**Capability gate:** do not select tooling or claim native E2E coverage until it is proven to work with the supported Tauri runners.
