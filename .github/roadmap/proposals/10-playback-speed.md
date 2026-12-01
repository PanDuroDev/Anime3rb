## Goal
Let users change the playback rate using the active HTML video element.

## User benefit
Provides control over playback pace without switching video sources.

## Scope
- Add a compact speed menu with a practical set of standard rates and a 1× reset.
- Apply the rate to the active video element.
- Preserve the selected rate when the source/quality changes within the same episode.
- Define and document whether the preference is session-only or saved locally.

## Out of scope
No frame interpolation, transcoding, custom pitch processing, subtitles, audio-track selection, or Auto Next.

## Acceptance
The selected rate changes actual playback; 1× resets correctly; source changes do not unexpectedly reset the preference; unsupported values fail safely; tests cover selection and source replacement.

**Coordination:** keep the behavioral change separate from the Player component refactor.
