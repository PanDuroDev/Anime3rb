# Add Linux build and release support

## Goal
Build, package, and publish Anime3rb for a clearly defined set of Linux distributions and architectures.

## User benefit
Expands desktop availability beyond Windows for users who prefer Linux.

## Proposed scope
- Select and document supported Linux targets and package formats based on Tauri dependencies.
- Add a Linux CI build using maintained runners and required system libraries.
- Publish clearly named, versioned Linux artifacts with checksums or release metadata as appropriate.
- Document installation dependencies, updater limitations, and supported desktop environments.

## Explicit non-goals
- Do not claim universal compatibility with every Linux distribution.
- Do not change Windows or Android release behavior.
- Do not add auto-update behavior unless it is implemented and verified for Linux separately.

## Acceptance criteria
- [ ] CI builds the selected Linux target from a clean environment.
- [ ] Published artifacts install and launch in the documented test environment.
- [ ] Runtime dependencies and updater limitations are documented.
- [ ] Existing Windows and Android jobs remain unaffected.
- [ ] Release artifacts follow the existing version/tag convention.

## Dependencies and coordination
Keep this platform-specific and independent of the macOS PR. Verify Tauri/Linux system dependencies and release format before implementation.

## Work constraints
- Inspect current code, workflows, open PRs, and relevant official platform documentation before implementation.
- Preserve behavior and existing platform support.
- Keep each platform/module responsibility isolated and avoid unrelated workflow edits.
- Report the exact build targets and environments that were actually tested.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It contains no application or build implementation.
