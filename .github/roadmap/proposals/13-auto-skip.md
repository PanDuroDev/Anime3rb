# Add configurable Auto Skip for verified opening and ending ranges

## Goal
Automatically seek past verified opening/ending intervals returned by the existing skip-data integration when Auto Skip is enabled.

## User benefit
Removes repeated manual skipping while preserving the existing Skip controls and user choice.

## Scope
- Add Auto Skip preferences to the dedicated Settings page.
- Confirm which returned intervals are opening/ending markers; do not infer their type from timing alone.
- Preserve any minimal marker type needed at the data boundary if the current response drops it.
- Apply each eligible interval at most once per episode playback and respect seek/duration boundaries.
- Keep manual Skip available independently of the automatic setting.

## Out of scope
No filler skipping, scene recognition, invented timestamps, skip-provider redesign, or Auto Next.

## Acceptance criteria
- Only verified opening/ending ranges are skipped when enabled.
- Missing or ambiguous marker data causes no automatic seek.
- Ranges are not applied repeatedly.
- Manual Skip remains functional.
- Tests cover boundaries, duplicate events, and setting changes.

## Dependencies
Requires the Settings preference foundation and must reuse the existing skip provider. If marker type cannot be verified, keep Auto Skip disabled for those ranges rather than guessing.

## PR type
Planning only. No playback behavior is implemented in this PR.
