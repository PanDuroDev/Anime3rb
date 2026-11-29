# Player controls shrink below usable touch sizes on phones

**Severity:** P2 — every primary control is a mis-tap risk
**Area:** Player controls, mobile layout
**Files:** `src/styles/responsive.css`, `src/styles/player.css`, `index.html`, `src-tauri/android/MainActivity.kt`

## Problem

The phone rules trade hit area for width, and the result is a control row that is hard to operate with a thumb:

| Control | ≤600 px | ≤360 px |
|---|---|---|
| Row buttons (play, ±10 s, mute, lock, fullscreen) | 28 × 28 px (`responsive.css:83-87`) | 26 × 26 px (`:114-122`) |
| Skip / Next pills | 30 px tall (`:110`) | 30 px tall |
| Seek bar | 14 px tall (`:111`) | 14 px tall |
| Volume slider | 36 px (`:111`) | 30 px (`:122`) |

The seek bar is an 18 px strip on desktop (`player.css:240`) and its thumb is 11 px with `opacity: 0` until hover (`player.css:253-263`). A touch screen never produces hover, so the thumb is never visible; the user drags a transparent bar.

The same row also keeps a volume slider on touch (`responsive.css:88-92`), which duplicates the hardware volume keys and takes 30–62 px away from the controls that have no hardware equivalent.

None of the player CSS uses `env(safe-area-inset-*)`, and the player is edge-to-edge on Android since 0.2.3 (`responsive.css:33-34`). On a device with a gesture bar or a display cutout, the bottom row can sit under the system gesture area.

## Why it happens

The ≤600 px and ≤360 px blocks were added to fit more buttons into the row without wrapping, so sizes were reduced step by step. Touch target size was not part of the constraint, and the hidden thumb relies on a hover state that does not exist on touch.

## Impact

- Mis-taps on play/pause, lock, and fullscreen; the lock button is especially costly because it makes the whole bar inert.
- Grabbing the seek thumb is guesswork, and a missed drag seeks to the tapped position instead.
- The volume slider competes for space with controls that cannot be replaced by hardware keys.
- On gesture-navigation phones the bottom row can overlap the system gesture area.

## Suggested direction

Keep hit areas at 48 px even when the icon is drawn smaller, give the seek bar a taller invisible hit area and a visible thumb while dragging, hide the volume slider on coarse pointers in favour of the existing right-side vertical swipe, and respect the safe-area insets.

## How to verify

On a phone (or with device emulation at 360 px): measure the tap area of the play and fullscreen buttons, try to grab the seek thumb, and check whether the bottom row clears the gesture bar in landscape fullscreen.


## Resolution

Implemented in this pull request:

- Mobile player buttons and Skip / Next pills keep a minimum 48px touch height; the 26px and 28px overrides are removed.
- The seek input uses a 48px touch area and a visible 14px thumb on coarse pointers, with the thumb also revealed during keyboard focus or pointer dragging.
- The volume slider is hidden on coarse-pointer devices; touch volume remains available through the existing right-side vertical swipe and device volume keys.
- Very narrow layouts use two rows of four controls rather than shrinking targets to fit a single row.
- The viewport opts into safe-area reporting. Android's native host handles status-bar and display-cutout insets; fullscreen/theater CSS reserves the remaining navigation-bar side and bottom insets.
- The unlock button and quality-menu options also keep 48px touch targets; coarse-pointer phones and tablets use the same minimum target size.
- The unlock control uses the correct navigation-bar safe-area edge in both LTR and RTL layouts.
- Android's native host applies status-bar and display-cutout insets once, then clears those handled dimensions before forwarding insets to WebView. Navigation-bar insets remain available to the fullscreen player CSS, avoiding duplicate padding.

The repository build workflow is the validation gate. Physical-device checks for gesture navigation and the seek interaction are still recommended because browser emulation cannot fully reproduce Android system UI insets.
