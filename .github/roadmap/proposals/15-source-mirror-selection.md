# Verify whether playback sources expose distinct mirrors

## Goal
Determine whether the upstream episode response provides distinct server/mirror identities in addition to video-quality variants.

## Current limitation
The current source model exposes `label`, `res`, `premium`, and `src`; it does not define a separate mirror identity. A list of quality choices must not be mislabeled as a list of servers.

## Scope
- Inspect real source responses and identify whether multiple mirrors are returned for the same quality.
- Define a stable mirror identity only if the provider actually supplies one.
- Document how mirror selection could preserve playback position and cooperate with existing fallback/retry behavior.

## Out of scope
No selector built from quality labels, guessed server names, new third-party providers, or changes to Premium filtering/source refresh.

## Decision criteria
Proceed to a UI implementation only when distinct mirrors can be identified reliably and choosing one changes the actual media source. Otherwise document the limitation and do not add a misleading control.

## PR type
Planning/feasibility proposal only. No source-selection behavior is changed.