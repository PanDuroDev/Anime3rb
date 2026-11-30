# Extract scraper parsing and normalization from scrape.rs

## Goal
Move response parsing, validation, and normalized data mapping out of the large scrape.rs module into focused Rust modules.

## User benefit
Makes parsing logic easier to test and maintain without coupling it to network orchestration or UI-facing Tauri commands.

## Proposed scope
- Identify pure parsing and normalization functions currently embedded in scrape.rs.
- Move them into small modules with explicit input/output types.
- Keep existing parser behavior, validation rules, and error semantics unchanged.
- Add focused Rust unit tests for the extracted parsing boundaries.

## Explicit non-goals
- Do not change upstream request behavior or scraping strategy.
- Do not change the serialized frontend API contract.
- Do not rewrite unrelated Rust modules or add new providers.

## Acceptance criteria
- [ ] Pure parsing responsibilities are separated from request/capture orchestration.
- [ ] Existing source parsing, URL validation, Premium filtering, and quality normalization behavior remains intact.
- [ ] Rust tests cover valid, malformed, missing, and unsupported fields.
- [ ] The diff is behavior-preserving and does not duplicate validation logic.
- [ ] The frontend command contract remains unchanged.

## Dependencies and coordination
Coordinate with the separate scraper network/capture extraction PR. Keep parsing as the sole ownership boundary in this task; do not refactor request lifecycle at the same time.

## Work constraints
- Inspect current code, workflows, open PRs, and relevant official platform documentation before implementation.
- Preserve behavior and existing platform support.
- Keep each platform/module responsibility isolated and avoid unrelated workflow edits.
- Report the exact build targets and environments that were actually tested.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It contains no application or build implementation.
