## Goal
Replace debug-only Android release artifacts with properly signed release APKs suitable for normal installation and future in-place updates.

## User benefit
Users receive production release packages with a stable application identity instead of development/debug artifacts.

## Scope
- Configure signing from protected repository secrets or an approved signing service.
- Build release APKs for the supported ABIs and publish clearly named artifacts.
- Verify package identity, version, signing certificate, and compatibility with the app's update flow.
- Document keystore ownership, backup, rotation, and recovery.

## Out of scope
No committed keystore/passwords, new application features, or Play Store readiness claims without separate store compliance work.

## Acceptance
Release APKs use the intended production certificate; secrets never appear in source/logs; supported ABI builds install; package identity and upgrade behavior are verified; CI fails safely when signing configuration is missing.

**Dependency:** requires maintainer-owned signing material and a secure key-custody decision.
