# Player ignores single taps on touch screens

**Severity:** P1 — the primary mobile gesture does nothing
**Area:** Player input handling (touch)
**Files:** `src/components/Player.tsx`, `src/styles/player.css`

## Problem

On Android the video surface does not respond to a normal tap. Tapping the video once only makes the control bar appear; playback keeps running. To pause, the user has to tap again on the pause button in the bottom row, which is 28 px wide on a phone. Tapping the middle of the video a second time does not pause either: if the second tap lands on the same half within 450 ms it seeks ±10 s, otherwise it does nothing at all.

## Why it happens

Three separate guards stack up, and each one is individually reasonable:

1. `handlePointerDown` returns early for touch after calling `wake(true)` (`Player.tsx:594-600`). Touch input is only tracked for the double-tap gesture.
2. `handlePointerUp` implements seek-by-double-tap only: it compares the tap with `lastTouch` and seeks when both taps hit the same half within 450 ms (`Player.tsx:654-681`). A single tap is stored and forgotten.
3. The `<video>` element's `onClick` toggle is disabled for touch by design: `pointerType.current !== "touch"` (`Player.tsx:708-715`). It exists for mouse clicks only.

The centre play button is not a fallback. `.player.is-playing .center` is `opacity: 0; pointer-events: none` (`player.css:530`), so while playing there is nothing in the middle to hit; and once the bar auto-hides, the pause button is gone too.

## Impact

- The most common action in any video player — tap to pause — has no effect on Android.
- Pausing costs two taps and requires hitting a small target before the bar hides again.
- A slow double tap (over 450 ms) is silently discarded, which reads as an unresponsive player.
- Users who tap once and see the bar appear assume the tap was "used" to show the controls.

## Suggested direction

Give the video surface a single-tap play/pause on touch and keep the double-tap seek, resolving the two gestures explicitly (seek on the second tap and cancel the pending toggle, or toggle immediately and undo on the second tap). Keep taps that start on a real control out of the gesture, which the handler already does.

## Implementation in this PR

- A single tap on the video surface now toggles play/pause on touch.
- The toggle waits out the double-tap window, so a second tap on the same half still seeks ±10 s and cancels the pending toggle instead of pausing first.
- The window is 300 ms, matching the platform double-tap timeout (previously 450 ms for the seek gesture alone).
- Taps that start on a control, any new tap, a volume swipe, pointer cancellation, and unmount all clear the pending toggle.
- Desktop mouse behaviour is unchanged.

## How to verify

On Android: start an episode, wait until the control bar hides, then tap the middle of the video. Expected: playback pauses. Before this change: the bar appeared and playback continued.
