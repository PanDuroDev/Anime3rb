# Contributor and AI Work Rules

## Purpose
Define a predictable workflow for human contributors and AI agents so parallel work does not create duplicate work, conflicting edits, or unreviewed changes.

## Planning PRs versus implementation PRs
1. A **planning PR** contains only a proposal document describing the problem, user benefit, scope, non-goals, acceptance criteria, and dependencies. It must not change application code, runtime behavior, build workflows, or dependencies.
2. An **implementation PR** performs one approved task and contains the code, tests, and any narrowly required documentation for that task.
3. Do not start implementation merely because a planning PR exists. Wait for explicit maintainer approval of the task and its priority.
4. Never use a planning branch as the base for implementation. Start the implementation branch from the latest `main`, unless an approved dependency explicitly requires otherwise.
5. If the proposal proves unsupported, duplicated, or not worth the maintenance cost, update it with evidence and close it instead of implementing a misleading or unnecessary feature.

## Required rules
- **One PR, one responsibility.** Do not bundle unrelated fixes, features, dependency upgrades, or visual redesigns.
- **Inspect before starting.** Read current `main`, all open PRs, related issues, and recent merges. Search for existing behavior before proposing or changing it.
- **Declare ownership and overlap.** State the behavior and files owned by the task, dependencies, non-goals, and acceptance criteria.
- **Split large work.** Separate data/API, UI, platform integration, and broad refactors when they can be reviewed independently. State merge order and prerequisites.
- **Use isolated branches.** Do not push unrelated work to another task's branch.
- **Preserve existing behavior.** Avoid rewrites when a narrow fix is sufficient. Keep existing quality selection, source fallback, progress persistence, validation, and platform guards unless the task explicitly owns that behavior.
- **Verify real capabilities.** Do not add controls for data/actions the provider or target runtime does not support. Do not invent metadata, release dates, subtitle/audio tracks, or mirror identities.
- **Test the owned behavior.** Add focused regression tests. Run relevant formatting, type checks, Rust tests, and platform builds where applicable. Report exactly what passed, failed, or was not run.
- **Review the final diff.** Check for unrelated files, duplicate logic, race conditions, stale async results, resource leaks, platform regressions, and overlap with other PRs.
- **Protect user data.** Do not introduce accounts, telemetry, remote sync, or collection of personal data without a separate approved design, clear consent, and documented security implications.
- **Keep scope honest.** Do not describe planned or unverified capabilities as implemented or supported.
- **No automatic merge.** CI success does not authorize merging. Keep merge decisions with the repository owner.
- **Coordinate shared files.** When tasks touch a large shared file, agree on ownership and merge order, then reconcile against the latest `main`. Never overwrite another task to resolve a conflict.

## Required implementation-PR template
- **Goal and user benefit**
- **Current behavior and evidence**
- **Scope owned by this PR**
- **Explicit non-goals**
- **Files/modules expected to change**
- **Dependencies and coordination**
- **Acceptance criteria**
- **Tests and validation actually performed**
- **Known limitations and platform coverage**

## Acceptance criteria
- Planning and implementation work are clearly separated.
- Every task has one owner, a bounded scope, and explicit dependencies.
- Unsupported or unnecessary proposals are closed rather than implemented.
- Parallel work does not duplicate features or silently overlap responsibilities.
- Verification claims match the actual test and CI results.
- The maintainer retains approval and merge control.

## Out of scope
This proposal does not add automation, branch protection, CI workflows, code, or application features. Those require separate implementation PRs and explicit review.
