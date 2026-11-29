# Media failures leave the player spinning forever, with no fallback source

**Severity:** P1 — a single bad source kills the episode with no explanation
**Area:** Player media element, source selection
**Files:** `src/components/Player.tsx`, `src/styles/player.css`

## Problem

The player never listens for `error`, `stalled`, or `abort` on the `<video>` element. When the selected source cannot be fetched or decoded — expired URL, 403, unsupported codec, dropped connection — nothing clears the buffering state, so the spinner stays on screen indefinitely and the episode never starts.

There is also no fallback. `data.sources` is fetched once, the highest-resolution free source is chosen (`Player.tsx:129-148`), and a source that fails is never replaced by the next one in the list. The user can only recover by opening the quality menu and picking another source, if they know that is the fix.

## Why it happens

- The media listeners cover `loadedmetadata`, `durationchange`, `timeupdate`, `progress`, `play`, `pause`, `waiting`, `playing`, `canplay`, `ended`, and `volumechange` (`Player.tsx:263-341`). `waiting` sets `buffering = true` (`:301`) and only `playing` / `canplay` clear it (`:302`). A media error emits none of those.
- `buffering` is a boolean, so there is no distinction between "still loading" and "will never load", and no timeout.
- Every `play()` promise rejection is swallowed: `:206`, `:254`, `:258`, `:348-349`, `:837`, `:929`. Autoplay blocked by the WebView is indistinguishable from a successful play.
- The Android source filter already avoids resolutions above 720p (`:135-143`), which shows that high-bitrate sources are a known failure mode; the player just does not handle the remaining cases.

## Impact

- One unreachable or undecodable source means a dead player until the user manually changes quality or reloads the page.
- The spinner suggests progress, so users wait instead of retrying.
- On Android the `loadedmetadata`-driven autoplay after "Next" (`:257-259`) is not tied to a user gesture; if the WebView blocks it, the next episode opens paused at 0:00 with no message.
- Because `play()` rejections are discarded, the UI cannot tell the user that playback needs a tap.

## Suggested direction

Handle `error` and `stalled`, stop the spinner, and surface a short message. On failure, advance to the next source automatically before giving up, and mark the failing source in the quality menu. Treat a rejected `play()` as "paused, needs a tap" rather than ignoring it.

## How to verify

Point a selected source at an unreachable URL (or pick a 1080p source on a device that cannot decode it) and open the episode. The spinner runs forever with no error state and no automatic switch to another source.
