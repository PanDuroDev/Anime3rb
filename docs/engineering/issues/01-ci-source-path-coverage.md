## Problem
The `push` trigger in `.github/workflows/build.yml` uses a restrictive `paths` filter that omits application source files. Frontend, Rust and Android-only commits can reach `main` without triggering the main-branch build workflow.

## Impact
A source change may not receive a post-merge Windows and Android build, reducing confidence that the current `main` branch still compiles.

## Affected area
- `.github/workflows/build.yml`
- Frontend source and entry/config files
- Rust application source
- Android native source

## Expected outcome
Every change that can affect the shipped application or its build output should trigger the main-branch validation workflow. Documentation-only changes may remain excluded if that is an intentional policy.

## Completion criteria
- The push filter covers all application source and build-input paths, or the restrictive filter is removed.
- A source-only push to `main` demonstrably starts the build workflow.
- A docs-only change behaves according to the documented CI policy.

## Validation to perform
Verify the workflow trigger with representative frontend-only, Rust-only, Android-only and documentation-only changes.

---

**Tracking only:** this file records the problem and expected outcome. It does not change the workflow or application code.