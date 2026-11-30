# Assess and define an iOS support path

## Goal
Determine whether the current Tauri application can be supported on iOS with an achievable build, signing, and release process.

## User benefit
Provides a realistic path for future iPhone/iPad support instead of assuming desktop and Android support automatically extends to iOS.

## Proposed scope
- Audit current Tauri plugins, Rust dependencies, WebView behavior, and app features for iOS compatibility.
- Identify required macOS/Xcode runners, signing certificates, provisioning profiles, and device testing.
- Document unsupported APIs or platform-specific rewrites needed for playback, navigation, and source extraction.
- Produce a scoped implementation plan with a clear go/no-go recommendation.

## Explicit non-goals
- Do not claim iOS support in this assessment PR.
- Do not introduce iOS-specific code until compatibility gaps and signing ownership are agreed.
- Do not bundle iOS App Store submission or distribution.

## Acceptance criteria
- [ ] The audit lists confirmed compatible, incompatible, and unverified dependencies.
- [ ] Required Apple tooling and signing prerequisites are documented.
- [ ] Playback/source extraction risks are evaluated separately from basic UI compilation.
- [ ] A testable implementation sequence and explicit blockers are published.
- [ ] The maintainer can make an informed go/no-go decision.

## Dependencies and coordination
This is an assessment-first proposal. Begin only after reviewing current Tauri iOS support and plugin compatibility; a separate implementation PR is required after approval.

## Work constraints
- Inspect current code, workflows, open PRs, and relevant official platform documentation before implementation.
- Preserve behavior and existing platform support.
- Keep each platform/module responsibility isolated and avoid unrelated workflow edits.
- Report the exact build targets and environments that were actually tested.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It contains no application or build implementation.
