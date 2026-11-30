# Contributor and AI Work Rules

## Purpose
Define a predictable workflow for human contributors and AI agents working on Anime3rb. This proposal documents process only; it does not change application behavior.

## Required rules
1. **One PR, one responsibility.** A PR must solve one bug or deliver one clearly bounded capability. Do not bundle unrelated cleanup, features, dependency upgrades, or visual redesigns.
2. **Inspect before starting.** Read the current `main`, all open PRs, relevant issues, and recently merged work. Search for existing implementations before proposing or changing a feature.
3. **Declare ownership and overlap.** Every implementation PR must list its owned behavior and files/modules, related PRs, dependencies, and explicit non-goals. Do not duplicate behavior owned by another PR.
4. **Split large work.** Separate data/API work, UI work, platform integration, and broad refactors when they can be reviewed independently. Express dependencies explicitly; do not silently build on an unmerged branch.
5. **Use isolated branches.** Start from the latest `main` unless a dependency is explicitly approved. Never push unrelated changes to another task's branch.
6. **Preserve existing behavior.** Avoid rewrites when a narrow fix is sufficient. Keep existing quality selection, source fallback, progress persistence, platform guards, and accessibility behavior unless the PR explicitly owns that change.
7. **Test the owned behavior.** Add focused regression tests. Run relevant formatting, type checks, Rust tests, and platform builds where applicable. Report exactly what passed, failed, or could not be run; never imply that an unrun test passed.
8. **Review the final diff.** Check for unrelated files, duplicate logic, race conditions, stale async results, resource leaks, platform-specific regressions, and changes overlapping other open PRs.
9. **Keep scope and evidence honest.** Do not invent provider capabilities or metadata. Handle unavailable upstream data explicitly. Avoid adding unsupported settings or controls that do not affect real behavior.
10. **Protect user data and privacy.** Do not introduce accounts, telemetry, remote sync, or collection of personal data without a separately reviewed design, clear consent, and documented security implications.
11. **No automatic merge.** A PR stays open until the repository owner explicitly requests its merge. CI success alone is not merge permission.
12. **Coordinate shared files.** If multiple PRs must touch a large shared file, agree on ownership and merge order first, then rebase/reconcile against the latest `main`. Never overwrite another PR's work to resolve a conflict.

## Required implementation-PR template
- **Goal / user benefit**
- **Current behavior and evidence**
- **Scope owned by this PR**
- **Explicit non-goals**
- **Files/modules expected to change**
- **Dependencies and coordination with other PRs**
- **Acceptance criteria**
- **Tests and validation performed**
- **Known limitations / platform coverage**

## Acceptance criteria
- Contributors can identify the exact scope and owner of every PR.
- Parallel work does not duplicate features or silently overlap responsibilities.
- Large changes are split into reviewable, dependency-aware stages.
- Verification claims match the actual CI and local test results.
- The maintainer retains merge control.

## Out of scope
This proposal does not add automation, branch protection, CI workflows, code, or application features. Those require separate implementation PRs and explicit review.
