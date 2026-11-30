# Build and publish production-signed Android APKs

## Goal
Replace debug-only Android release artifacts with properly signed production release APKs.

## User benefit
Provides users with installable release builds suitable for normal distribution and future in-place updates.

## Proposed scope
- Define secure Android signing configuration using repository secrets or a protected signing service.
- Build release variants for the supported ABIs and publish clearly named artifacts.
- Verify package identity, version metadata, signing certificate, and updater compatibility.
- Document keystore ownership, rotation, backup, and recovery responsibilities.

## Explicit non-goals
- Do not commit keystore files or passwords to the repository.
- Do not change application features or player behavior.
- Do not claim Play Store readiness unless all store policy and bundle requirements are separately met.

## Acceptance criteria
- [ ] Release APKs are signed with the intended production certificate and not debug keys.
- [ ] Signing material is never printed in logs or committed.
- [ ] All intended ABI artifacts build and install on supported devices.
- [ ] Upgrade compatibility is verified against the previously distributed package identity.
- [ ] CI fails clearly when signing secrets are missing or invalid.

## Dependencies and coordination
Requires maintainer-owned signing material and a documented release-key custody plan. Coordinate with the release workflow and Android updater before implementation.

## Work constraints
- Inspect the current data formats, build workflow, and open PRs before implementation.
- Preserve user data and backward compatibility where applicable.
- Never commit secrets or claim validation without successful checks.
- Keep this work isolated from unrelated platform or UI changes.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document contains no implementation.
