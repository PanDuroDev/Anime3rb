# Assess and define an iOS support path

## Status
Feasibility assessment only. iOS is not a currently supported target and no implementation commitment is implied.

## Goal
Determine whether the current Tauri client and its streaming/source-extraction approach can realistically work on iOS.

## Scope
- Audit Tauri plugins, Rust dependencies, WebView APIs, playback, navigation, and source capture for iOS compatibility.
- Identify Xcode/macOS runner, signing, provisioning, and device-testing requirements.
- Separate basic UI build feasibility from reliable episode-source playback feasibility.
- Publish a go/no-go recommendation and the smallest viable implementation plan.

## Out of scope
No iOS code, App Store submission, distribution promise, or new signing setup.

## Acceptance criteria
- The report lists confirmed, unknown, and incompatible dependencies.
- Platform prerequisites and playback/source risks are documented.
- Major blockers are explicit.
- A clear go/no-go recommendation is provided.

## Start gate
This assessment is optional and should begin only if iOS is a product target worth evaluating.

## PR type
Planning/assessment only. No iOS implementation is included.