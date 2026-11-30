# Assess whether the current sources support audio-track selection

## Goal
Verify whether Anime3rb's current playback sources expose selectable alternate audio tracks before planning a player control.

## Current limitation
The current frontend `Source` / `EpisodeData` contract contains only source label, resolution, Premium flag, and media URL. The current Player has no audio-track discovery or selection path.

## Scope
- Inspect actual upstream source payloads and media formats for alternate audio-track metadata.
- Verify whether supported Windows and Android WebViews can enumerate and switch those tracks for the formats in use.
- Document a minimal supported contract and reproducible test case if the capability exists.

## Out of scope
Do not add a selector, scrape undocumented endpoints, alter media streams, or claim support based only on multiple video qualities.

## Decision criteria
Proceed to an implementation PR only if a supported source exposes distinct audio tracks and the target runtime can switch them reliably. Otherwise record the limitation and close this feature as unsupported for now.

## PR type
Planning/feasibility proposal only. No player UI or playback behavior is changed.