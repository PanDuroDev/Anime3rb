# Android fullscreen leaves the system UI and orientation in a stale state

**Severity:** P2 — fullscreen is incomplete and can strand the app in landscape
**Area:** Android host activity, player fullscreen bridge
**Files:** `src-tauri/android/MainActivity.kt`, `src/components/Player.tsx`

## Problem

The web player drives the Android activity through `setPlayerUiState(fullscreen, controlsHidden)` (`Player.tsx:531-535`), and the activity's handling of that state has four gaps.

### 1. Only the status bar is hidden

`applyPlayerSystemUi()` calls `controller.hide(WindowInsetsCompat.Type.statusBars())` and never touches `navigationBars()` (`MainActivity.kt:97-107`). In landscape fullscreen the navigation bar or gesture pill stays on screen over the video, even when the player controls are hidden. The hide is also not tied to `controlsHidden`; the system UI is applied on `onResume` and on state changes only.

### 2. Exiting fullscreen does not restore the previous orientation

`setPlayerUiState(false, …)` sets `requestedOrientation = SCREEN_ORIENTATION_UNSPECIFIED` (`MainActivity.kt:81-89`). If the phone is still held sideways, the app stays in landscape with the portrait watch layout, and whatever orientation policy the activity had before fullscreen is discarded.

### 3. Restored native state can contradict the web UI

`onCreate` restores `playerFullscreen` from `savedInstanceState` and, when true, immediately forces `SENSOR_LANDSCAPE` (`MainActivity.kt:18-25`); `onResume` then applies the hidden status bar (`:76-79`). After process death the WebView starts at the home page, so the app can come back in forced landscape with the status bar hidden while no player is on screen. The native flags outlive the web state that produced them.

### 4. Nothing keeps the screen awake

There is no `FLAG_KEEP_SCREEN_ON`, no `setKeepScreenOn`, no Screen Wake Lock, and no media session anywhere in the app. A long episode can be interrupted by the system screen timeout, and playback has no lock-screen or notification controls.

## Impact

- The navigation bar remains visible in fullscreen, so the video is not actually edge-to-edge.
- Leaving fullscreen can leave the app in landscape until the user rotates the device.
- After the activity is recreated the app can start in a fullscreen-like state with no player, which is disorienting and hard to exit.
- The screen can turn off during playback; there is no way to control playback from outside the app.

## Suggested direction

Hide both system bar types while in fullscreen and restore them when controls are shown, remember and restore the pre-fullscreen `requestedOrientation`, keep the source of truth for player state in the web layer (or clear the native flags when the player unmounts), and hold a wake lock while playback is running.

## How to verify

On Android: enter fullscreen in landscape and check whether the navigation bar/gesture pill is still drawn over the video; exit fullscreen while holding the phone sideways and watch the orientation; play an episode and leave the phone untouched until the screen timeout; then kill the app from the recents screen while in fullscreen and reopen it.
