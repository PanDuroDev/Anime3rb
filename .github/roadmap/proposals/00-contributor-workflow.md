# Contributor and AI Work Rules

## Purpose

Define one predictable workflow for human contributors and AI agents working in Anime3rb. These rules prevent duplicate implementations, conflicting edits, unverified claims, and changes that bypass maintainer review.

The repository currently uses Tauri 2, React 19, TypeScript, and Rust. Apply the checks that match the files and behavior a task actually changes; do not run or claim irrelevant checks.

## Authority and approval

- The repository owner/maintainer controls task priority, scope approval, review, and merging.
- A planning PR is a proposal, not permission to implement it.
- Begin implementation only after the maintainer explicitly approves the task. Approval applies only to the stated scope; it does not authorize unrelated cleanup or merging.
- Never merge a PR, enable auto-merge, or close another contributor's PR unless the maintainer explicitly requests that action.
- When instructions conflict or a dependency/ownership boundary is unclear, stop before making the conflicting change and ask the maintainer to resolve it.

## Planning PRs versus implementation PRs

### Planning-only PR

A planning PR must:

- Contain proposal/documentation changes only. It must not change application source, tests, dependencies, build workflows, release configuration, or repository settings.
- Explain the problem, user benefit, current behavior/evidence, proposed scope, explicit non-goals, acceptance criteria, dependencies, risks, and capability constraints.
- Identify likely owners/files and any overlap with active work.
- Verify important external prerequisites, such as provider data, API behavior, platform support, licensing, and rate limits, before recommending implementation.
- State that approval is required before implementation begins.

A planning PR does not reserve files, authorize code changes, or become the base branch for implementation.

### Implementation PR

An implementation PR:

- Implements one approved task with one clear responsibility.
- Starts from the latest `main`, not from a planning branch, unless the maintainer explicitly approves a dependency that requires another base.
- Includes focused tests and only documentation needed to explain the implemented behavior.
- Does not bundle unrelated features, refactors, dependency upgrades, or visual changes.
- Describes exactly what changed and what remains unsupported or unverified.

If a proposal is unsupported, already implemented, duplicated, or not worth its maintenance cost, record the evidence and recommend closing it instead of building a misleading feature.

## Contributor and AI checklist

### Before changing files

- [ ] Read the current `main` branch and understand the relevant modules, contracts, tests, and platform guards.
- [ ] Inspect all open PRs, related issues, recent merges, and changed-file lists for overlapping work.
- [ ] Search the codebase and documentation for existing behavior before adding another implementation.
- [ ] Confirm that the maintainer approved this exact task and that the requested work belongs in this PR.
- [ ] Write down the behavior being changed, expected files/modules, explicit non-goals, dependencies, and acceptance criteria.
- [ ] Identify a single owner for each shared file or module. Agree on the merge order when multiple PRs need the same area.
- [ ] Verify provider capabilities and target-platform support from actual responses, official documentation, or reproducible tests. Do not infer support from labels or assumptions.

### While implementing

- [ ] Work on the assigned PR branch only. Never push unrelated work to another task's branch.
- [ ] Keep the diff limited to the approved scope; do not perform opportunistic cleanup.
- [ ] Preserve existing behavior and data contracts unless the task explicitly owns them.
- [ ] Preserve source-quality selection, fallback behavior, playback progress, validation, and platform-specific guards when those areas are not part of the task.
- [ ] Protect local user data. Do not add accounts, telemetry, remote sync, or personal-data collection without a separately approved design and clear user consent.
- [ ] Never commit secrets, signing material, credentials, private URLs, or generated local state.
- [ ] Handle asynchronous work safely: prevent stale responses/events from overwriting current state, and clean up listeners, tasks, timers, and WebViews where applicable.
- [ ] Do not add controls for unavailable actions or fabricate metadata, release dates, subtitle/audio tracks, mirror identities, or provider capabilities.
- [ ] Update tests when behavior changes. Prefer focused regression coverage over broad or unrelated test rewrites.

### Before requesting review

- [ ] Review the complete diff against the PR base and remove unrelated changes.
- [ ] Check for duplicate logic, changed public contracts, race conditions, stale async results, resource leaks, unsafe URLs, privacy/security issues, and platform regressions.
- [ ] Run the relevant formatting, type-check, unit-test, and build commands that are available for the affected area.
- [ ] Check the PR's CI results. Investigate failures and distinguish code regressions from environment or unrelated baseline failures.
- [ ] Verify that documentation, screenshots, version numbers, and platform-support claims match the actual implementation.
- [ ] Record checks as passed, failed, blocked, or not run. Never claim a command or platform build succeeded unless it was actually executed successfully.
- [ ] Confirm the PR title, description, changed-file list, dependencies, and acceptance criteria are accurate.
- [ ] Leave approval and merge decisions to the maintainer.

## Validation guidance

Choose checks based on the changed code. The repository's scripts and workflows are the source of truth; check `package.json` and `.github/workflows` before relying on a command.

Common checks for this repository include:

- Frontend types and production bundle: `npm run typecheck` and `npm run build` (`build` runs type-checking before Vite).
- Rust formatting: `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`.
- Rust library tests: `cargo test --manifest-path src-tauri/Cargo.toml --lib`.
- Focused JavaScript/Node regression tests: run the matching scripts defined in `package.json`.
- Desktop or Android builds: run only when relevant to the change and when the required SDKs, targets, signing material, and environment are available.

A successful type-check is not a successful platform build. A successful Android build does not prove Windows behavior, and the reverse is also true. Report platform coverage precisely.

## Coordination and overlap

- Check active PRs before editing shared files, especially large entry points, player lifecycle code, scraper modules, settings/preferences, and build workflows.
- Declare file/module ownership in the task description. If ownership changes, update the affected contributors before pushing.
- Prefer small, reviewable PRs with explicit dependencies and merge order.
- Reconcile changes against the latest `main` before final review. Resolve conflicts by understanding both sides; never discard another PR's work merely to make a branch mergeable.
- Do not duplicate a feature already implemented in another open PR. Coordinate with its owner or wait for the dependency to merge.
- If the provider or platform cannot support the requested behavior, explain the evidence and stop rather than shipping a fake control or unreliable workaround.

## Reusable implementation-PR description template

Copy the template below into an implementation PR and replace every prompt. Remove sections that genuinely do not apply, but do not omit validation results or known limitations.

````markdown
## Goal and user benefit

What problem does this change solve, and who benefits?

## Current behavior and evidence

Describe the current behavior and link relevant code, issue, logs, provider responses, or documentation.

## Scope owned by this PR

- 
- 

## Explicit non-goals

- 
- 

## Files and modules

List the expected files/modules owned by this PR and explain any shared-file coordination.

## Dependencies and coordination

List prerequisite PRs/issues, external providers, platform requirements, and merge order. Write "None" when there are no dependencies.

## Implementation notes

Summarize the chosen approach, relevant data/API contracts, compatibility considerations, and safeguards.

## Acceptance criteria

- [ ] 
- [ ] 
- [ ] 

## Tests and validation

| Check / command | Result | Notes |
| --- | --- | --- |
| | Not run | |

Also state which checks were not run and why. Do not report a planned check as a completed check.

## Platform coverage

- Windows:
- Android:
- Other supported targets:

State what was actually built/tested, or write "Not verified".

## Risks and known limitations

List remaining risks, unsupported provider/platform behavior, and follow-up work. Write "None known" only after checking.

## Screenshots or recordings

Include before/after evidence for visible UI changes. Write "Not applicable" for non-visual work.

## Maintainer notes

Call out decisions or review help needed. Do not treat CI success as merge approval.
````

## Acceptance criteria

- Planning-only proposals are clearly separated from implementation work.
- Every implementation task has explicit maintainer approval, one responsibility, bounded ownership, dependencies, and acceptance criteria.
- Contributors inspect existing behavior and overlapping work before editing.
- Provider and platform capabilities are verified rather than assumed.
- Changes preserve unrelated application behavior and user data.
- Validation reports accurately distinguish passed, failed, blocked, and unrun checks.
- The maintainer retains control over approval and merging.

## Out of scope

This document does not add automation, branch protection, CI workflows, code, dependencies, release configuration, or application features. Those require separately approved implementation work and review.
