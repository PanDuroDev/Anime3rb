## Goal
Reduce download and installed size of Android release artifacts without removing required runtime functionality.

## User benefit
Makes installation and updates faster and uses less device storage and mobile data.

## Scope
- Record the current size of each release ABI artifact.
- Identify the largest native libraries, assets, and duplicated resources.
- Apply safe release optimization and ABI-specific packaging.
- Compare before/after sizes and verify startup, navigation, playback, and updates.

## Out of scope
No removal of required codecs/libraries, reduced architecture support without approval, or unrelated Android UI changes.

## Acceptance
A measurable reduction is shown against a recorded Release baseline; each APK contains the correct ABI; required assets remain present; core app and updater checks pass.

**Dependency:** measure against production Release builds from the Android-signing work, not Debug APKs.
