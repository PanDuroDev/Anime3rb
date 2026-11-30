# Add configurable automatic intro and outro skipping

## Goal
Automatically seek past valid intro/outro ranges supplied by the existing skip-data integration when Auto Skip is enabled.

## User benefit
Reduces repeated manual skipping while allowing users to disable automation or keep using the existing manual Skip action.

## Proposed scope
- Add Auto Skip preferences to the dedicated Settings page, with clear enable/disable behavior.
- Use only validated intro/outro intervals already returned by the supported skip-data providers.
- Apply each interval at most once per playback session and handle seek/range boundaries safely.
- Keep manual Skip controls available regardless of the automatic setting.

## Explicit non-goals
- Do not skip filler episodes or arbitrary scenes.
- Do not invent skip timestamps when providers return no valid interval.
- Do not alter AniSkip lookup reliability or its backend cache in this PR.
- Do not implement Auto Next.

## Acceptance criteria
- [ ] Valid configured intro/outro ranges are skipped automatically only when enabled.
- [ ] No skip occurs for missing, malformed, or unsupported intervals.
- [ ] Each range is applied at most once per episode playback and does not loop.
- [ ] Manual Skip continues to work when Auto Skip is disabled or enabled.
- [ ] Settings persist and tests cover missing data, boundary conditions, duplicate events, and toggling.

## Dependencies and coordination
Depends on the dedicated Settings page and existing skip metadata contract. Coordinate with current manual Skip behavior; this PR must not duplicate or rewrite the skip provider.

## Work constraints
- Inspect current settings, player, source-provider contracts, open PRs, and merged work before implementation.
- Keep this task isolated and do not add unrelated player controls.
- Add focused tests and verify supported Windows/Android behavior where applicable.
- Report capability limitations honestly; do not leave inert controls in the UI.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No application behavior or source code is changed by this document.
