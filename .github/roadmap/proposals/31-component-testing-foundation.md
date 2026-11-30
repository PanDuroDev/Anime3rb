## Goal
Establish a maintainable test setup for React components and screen-level states without launching the native app.

## User benefit
Catches interface regressions in loading/error states, navigation callbacks, and player/settings controls before release.

## Scope
- Select a test runner and DOM environment compatible with the current Vite/React versions.
- Add isolated Tauri API mocks and reusable render helpers.
- Add a small set of meaningful tests for shared components and asynchronous states.
- Document test conventions and commands for contributors.

## Out of scope
No broad rewrite of existing Node/Rust tests, native E2E automation, or replacement of platform builds.

## Acceptance
Components can be rendered and tested deterministically; Tauri calls have a consistent mock boundary; initial tests assert user-visible behavior; tests run locally and in CI; commands are documented.

**Dependency:** inspect current test scripts first. This PR owns the component-test foundation only.
