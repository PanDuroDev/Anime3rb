# Add a React component testing foundation

## Goal
Establish a repeatable way to test React screens and components without launching the full native app.

## User benefit
Catches UI-state regressions in search, navigation, player controls, settings, and empty/error states before release.

## Proposed scope
- Select a test runner and DOM environment compatible with the current Vite/React toolchain.
- Add reusable Tauri API mocks and test utilities without mocking away the behavior under test.
- Create representative tests for shared components and asynchronous loading/error states.
- Document how contributors add and run component tests locally and in CI.

## Explicit non-goals
- Do not rewrite existing unit tests.
- Do not add full end-to-end automation in this PR.
- Do not replace platform build validation.

## Acceptance criteria
- [ ] The test runner can render React components and assert user-visible behavior.
- [ ] Tauri APIs are mocked through a consistent isolated test boundary.
- [ ] At least a few representative shared components have meaningful tests.
- [ ] Tests run deterministically in CI and locally.
- [ ] Documentation explains the test command and conventions.

## Dependencies and coordination
Inspect existing Node/Rust tests and package scripts first. This PR owns component-test setup; end-to-end workflows are separate.

## Work constraints
- Read the current module boundaries and all open PRs before implementation.
- Preserve behavior; this is not permission for broad cleanup or redesign.
- Avoid concurrent ownership of the same large source file.
- Add or adapt automated tests and report the exact executed checks.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It describes intended work and does not implement it.
