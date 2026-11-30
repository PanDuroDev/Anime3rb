# Add Linux build and release support

## Status
Optional platform expansion, not a prerequisite for the current Windows and Android app.

## Goal
If Linux is an approved target, build and publish packages for a clearly defined set of distributions and architectures.

## Scope
- Confirm the intended Linux audience and supported target formats first.
- Verify Tauri system dependencies and package formats.
- Add Linux CI packaging and versioned release artifacts.
- Document runtime dependencies and updater limitations.

## Out of scope
No claim of universal Linux compatibility, changes to Windows/Android behavior, or auto-update support without separate verification.

## Acceptance criteria
- Selected targets build on clean runners.
- Packages install in documented environments.
- Runtime dependencies are documented.
- Existing platform jobs remain unaffected.

## Start gate
Do not implement until the maintainer confirms Linux is a supported product target.

## PR type
Planning proposal only. No CI or build configuration is changed.