# Add macOS build and release support

## Goal
Build, package, and publish Anime3rb for supported macOS architectures using a maintained macOS runner.

## User benefit
Makes the desktop app available to users on Apple computers.

## Proposed scope
- Define supported Apple Silicon and/or Intel targets based on the current Tauri toolchain.
- Add macOS CI build and package steps with clear artifact names.
- Evaluate signing and notarization requirements and document what is required for trusted distribution.
- Document updater support and any platform-specific restrictions.

## Explicit non-goals
- Do not claim signed/notarized distribution until certificates and notarization are configured.
- Do not change Windows, Android, or Linux build behavior.
- Do not bundle iOS work into the macOS desktop PR.

## Acceptance criteria
- [ ] CI produces the selected macOS package(s) from a clean macOS runner.
- [ ] The application launches on each architecture claimed as supported.
- [ ] Signing/notarization state is accurately reported and configured where approved.
- [ ] Release naming and versioning match the existing workflow.
- [ ] Other platform jobs remain unaffected.

## Dependencies and coordination
Independent of Linux build support. Requires a maintainer decision on Apple developer certificates and distribution expectations.

## Work constraints
- Inspect current code, workflows, open PRs, and relevant official platform documentation before implementation.
- Preserve behavior and existing platform support.
- Keep each platform/module responsibility isolated and avoid unrelated workflow edits.
- Report the exact build targets and environments that were actually tested.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It contains no application or build implementation.
