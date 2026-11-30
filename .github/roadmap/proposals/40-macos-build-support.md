# Add macOS build and release support

## Status
Optional platform expansion; not required for the current Windows and Android targets.

## Goal
If macOS is approved as a target, build and package the app for the selected Intel and/or Apple Silicon architectures.

## Scope
- Confirm target architectures and distribution expectations.
- Add macOS CI build/package steps.
- Decide whether signing and notarization are required and configure them only with approved certificates.
- Document updater and platform limitations.

## Out of scope
No claims of trusted signed distribution before signing/notarization is configured, and no iOS work in this PR.

## Acceptance criteria
- Selected packages build and launch on their target architectures.
- Signing status is accurate.
- Release naming matches the project.
- Windows/Android jobs remain unaffected.

## Start gate
Requires maintainer approval of macOS as a target and ownership of Apple signing credentials.

## PR type
Planning proposal only. No CI or build configuration is changed.