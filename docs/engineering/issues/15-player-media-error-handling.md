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

## Implementation

PR 53 now handles media `error` and unexpected `abort` events, and treats sustained `waiting`/`stalled` states as failed sources only after a 12-second grace period. Media errors are checked against the active source URL so delayed events from a previous source cannot incorrectly fail the replacement. Failed sources are marked in the quality menu and the player automatically tries the next eligible source. When every eligible source fails, buffering stops and the player displays a recovery message.

Rejected `play()` calls are no longer discarded. Autoplay-policy failures leave the video paused and tell the user to tap Play. A failed selected source can also be retried with the Play control. Intentional source changes and episode changes are guarded so their normal load aborts do not count as media failures.

## Verification

- Run `npm run build` to execute the TypeScript check and production build.
- During playback, test an unreachable source with at least one alternate source and confirm the player switches automatically.
- Test a source URL that redirects to another host and confirm playback still starts and reports time correctly.
- Test a source that remains stalled; confirm fallback occurs only after the grace period.
- Make all eligible sources fail and confirm the spinner stops, the failed qualities are marked, and the recovery message is visible.
- Test autoplay being blocked by the WebView and confirm playback stays paused with a tap-to-play message.
