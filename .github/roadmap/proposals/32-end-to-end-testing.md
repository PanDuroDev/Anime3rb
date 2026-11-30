# Add end-to-end tests for critical app journeys

## Goal
Exercise the main user journeys across navigation and key application screens using a repeatable automated smoke suite.

## User benefit
Detects integration failures that isolated unit/component tests cannot catch.

## Proposed scope
- Choose an E2E strategy compatible with the Tauri app and available CI runners.
- Cover core journeys: launch, search, browse, open anime details, navigate to an episode, and return/back.
- Use deterministic fixtures or mocked upstream responses rather than unstable live scraping.
- Add clear artifacts/logs for failed runs and document native-platform coverage limits.

## Explicit non-goals
- Do not make tests depend on live Anime3rb/Vid3rb availability.
- Do not attempt to validate copyrighted media playback with external production streams.
- Do not replace unit, Rust, or component tests.

## Acceptance criteria
- [ ] The critical navigation journey can run repeatedly with deterministic fixtures.
- [ ] Failures identify the failed screen/action and preserve useful diagnostics.
- [ ] CI runs the supported E2E target without relying on live upstream services.
- [ ] The suite documents which behavior is browser-mocked versus native-device tested.
- [ ] Tests include at least one error/recovery path.

## Dependencies and coordination
Build on the component testing conventions where useful. Verify the available Tauri/WebView automation support before selecting tooling; do not promise native E2E coverage without a working runner.

## Work constraints
- Read the current module boundaries and all open PRs before implementation.
- Preserve behavior; this is not permission for broad cleanup or redesign.
- Avoid concurrent ownership of the same large source file.
- Add or adapt automated tests and report the exact executed checks.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It describes intended work and does not implement it.
