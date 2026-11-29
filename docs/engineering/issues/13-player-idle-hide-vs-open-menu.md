# The idle timer hides the control bar while a menu is open

**Severity:** P1 — the quality menu becomes unusable during playback
**Area:** Player idle hide/show state machine
**Files:** `src/components/Player.tsx`, `src/styles/player.css`

## Problem

Opening the settings menu does not stop the idle timer. 2.5 seconds after the last pointer activity the player hides its controls, and the open menu disappears with them while `menu` stays `true`. The next pointer move brings the bar and the menu back, and 2.5 seconds later they vanish again, until the user manages to pick a quality.

The same mechanism affects reading the menu on touch: any tap restarts the timer, but studying the list for 2.5 seconds hides it.

## Why it happens

`wake()` starts a 2500 ms timer whose callback calls `setHidden(true)` whenever playback is running and the player is not locked (`Player.tsx:424-429`). The callback never checks `menu`. The settings panel is rendered inside `.row` (`Player.tsx:902-940`), and `.player.hide .seek-wrap, .player.hide .row { display: none !important }` (`player.css:119-122`) removes that row. `.player.hide .controls * { background-color: transparent !important }` (`player.css:124-127`) would also strip the panel's background if the row were still visible.

Because `menu` is still `true`, the trigger advertises `aria-expanded="true"` and the panel keeps `role="dialog"` while nothing is on screen. Screen-reader and keyboard users are told a dialog is open that they cannot see or reach.

The paused state is not affected: the `[playing]` effect clears the timers and forces `hidden = false` when playback pauses (`Player.tsx:453-474`). The bug only appears while the video is playing, which is when most users change quality.

## Secondary problem: the 1.5 s deferred reveal

When the bar is hidden and a Skip or Next pill is visible, `wake()` does not reveal the bar. It schedules the reveal 1500 ms later and returns (`Player.tsx:408-415`). On desktop that means moving the mouse over the video appears to do nothing for a second and a half while a pill is on screen. Touch bypasses this path with `wake(true)` (`Player.tsx:599`), so the same intent behaves differently depending on the input device.

## Impact

- Changing quality during playback is a race against a 2.5 s timer.
- The panel's ARIA state lies whenever it is hidden, which is an accessibility defect.
- Desktop users experience a dead-feeling 1.5 s window whenever Skip/Next is visible.

## Suggested direction

Treat an open menu (and any other transient panel) as a reason to suspend the idle hide, and close the menu when the bar is intentionally hidden so state and markup agree. Reconsider whether a visible pill really justifies delaying the whole bar reveal.

## Verification

- Desktop: start playback, open Settings, and leave the pointer still for longer than 2.5 seconds. The quality panel and control bar must remain visible.
- Touch: open Settings and leave the list untouched for longer than 2.5 seconds. The panel must remain visible and the cursor must not be hidden over it.
- Close Settings during playback. The normal 2.5-second idle hide timer must resume.
- When the bar is hidden and a Skip or Next pill is visible, the first pointer movement must reveal the full control bar immediately.

## Resolution

Implemented in PR #55:

- Opening Settings suspends the control-bar and cursor idle timers; closing it resumes the normal timer.
- The idle-hide callback checks the latest menu state and keeps the menu state closed whenever controls are hidden.
- Removed the 1.5-second Skip/Next-dependent reveal delay so mouse and touch interactions reveal controls consistently.
