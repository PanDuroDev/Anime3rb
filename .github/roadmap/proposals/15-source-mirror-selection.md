# Add explicit source and mirror selection

## Goal
Let users choose between distinct upstream playback servers or source variants when the provider exposes stable identities for them.

## User benefit
Gives users a manual alternative when one mirror is slow or unavailable, without confusing mirror choice with video resolution.

## Proposed scope
- Audit the scraper response and define a distinct server/source identity separate from quality/resolution labels.
- Expose available server choices in the player only when multiple real alternatives exist.
- Keep quality selection and per-source fallback behavior independent.
- Handle source changes while preserving playback position and user playback intent where possible.

## Explicit non-goals
- Do not display quality options as if they were different mirrors.
- Do not invent server names or show a selector when only one source is available.
- Do not bypass Premium filtering, URL validation, or expired-source recovery.
- Do not add arbitrary third-party source providers.

## Acceptance criteria
- [ ] The UI distinguishes server identity from resolution and quality.
- [ ] A user-selected mirror becomes the active source when valid.
- [ ] Changing mirrors preserves playback position when possible and falls back safely on failure.
- [ ] No selector is shown for a single-source response.
- [ ] Tests cover source identity mapping, invalid variants, and separation from quality selection.

## Dependencies and coordination
Requires confirmation that the upstream site returns multiple identifiable source variants. Coordinate with existing source parsing, Premium filtering, quality normalization, and source-refresh behavior; do not duplicate those policies.

## Work constraints
- Inspect current settings, player, source-provider contracts, open PRs, and merged work before implementation.
- Keep this task isolated and do not add unrelated player controls.
- Add focused tests and verify supported Windows/Android behavior where applicable.
- Report capability limitations honestly; do not leave inert controls in the UI.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No application behavior or source code is changed by this document.
