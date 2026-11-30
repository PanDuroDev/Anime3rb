# Reduce Android APK size and improve install efficiency

## Goal
Reduce the download and installed size of Android release artifacts without breaking supported devices.

## User benefit
Makes updates faster and uses less storage and data, especially on slower mobile connections.

## Proposed scope
- Measure APK size by ABI and identify the largest bundled resources, native libraries, and build outputs.
- Use release-appropriate optimization, resource trimming, and ABI packaging where safe.
- Avoid bundling unused architectures or duplicate assets in each package.
- Record before/after sizes and verify startup, playback, and updater behavior.

## Explicit non-goals
- Do not remove required codecs, runtime libraries, or supported architecture coverage without approval.
- Do not sacrifice playback stability for a smaller package.
- Do not combine size optimization with unrelated Android UI changes.

## Acceptance criteria
- [ ] Published size measurements show a meaningful reduction against a recorded baseline.
- [ ] Each supported ABI package contains only the required architecture-specific binaries.
- [ ] App startup, navigation, playback, and updates still work on representative devices.
- [ ] No required assets or native libraries are missing.
- [ ] CI validates artifact naming and packaging outputs.

## Dependencies and coordination
Coordinate with the Android production-signing PR so optimization is measured on release builds, not debug APKs.

## Work constraints
- Inspect the current data formats, build workflow, and open PRs before implementation.
- Preserve user data and backward compatibility where applicable.
- Never commit secrets or claim validation without successful checks.
- Keep this work isolated from unrelated platform or UI changes.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document contains no implementation.
