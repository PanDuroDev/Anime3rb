# Configurable Auto Skip for verified opening and ending ranges

## Status
Implemented in the Anime3rb player and the dedicated Settings page.

## User benefit
Automatically seeks past confirmed opening/ending sequences while preserving the existing manual Skip control and the user's choice.

## Preferences
- Auto Skip Opening and Auto Skip Ending are separate opt-in settings.
- Both are disabled by default and stored in the existing versioned `a3:preferences` record.
- Existing preference records remain compatible; missing new fields default to disabled.

## Marker handling
- Only explicit AniSkip `op` and `ed` markers are eligible for automatic seeking.
- `mixed-op` and `mixed-ed` may contain story footage, and `recap` is not an opening/ending; all remain manual-only.
- Marker type is preserved from the Rust provider response to the player. It is never inferred from the marker's position or duration.
- Malformed, ambiguous, non-finite, or out-of-duration intervals are ignored by Auto Skip.

## Playback behavior
- Each eligible interval is applied at most once per episode playback.
- Automatic seeking occurs only while the active episode is loaded and playing.
- The target is the provider's validated interval end, which is constrained to the actual episode duration.
- Preference changes are read during playback and take effect without restarting the episode.
- The existing manual Skip button continues to use the provider's merged ranges independently of Auto Skip.

## Out of scope
No filler skipping, scene recognition, invented timestamps, skip-provider redesign, or Auto Next changes.
