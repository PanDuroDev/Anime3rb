# Skip and Next pill presentation

**Severity:** P2  
**Area:** Player overlay layout, Skip / Next presentation  
**Files:** `src/components/Player.tsx`, `src/styles/player.css`, `src/styles/responsive.css`

## Original problem

The Skip and Next pills share the bottom overlay with the seek bar. Three presentation defects were identified:

1. The seek hover preview used a higher stacking order than the pill row, so it could obscure Skip and Next while hovering the timeline.
2. Touch layouts always displayed the Next thumbnail, but the label inherited the dark foreground intended for the light pill background. The dark thumbnail overlay made the label difficult to read.
3. Hiding the seek and control rows with `display: none` collapsed their grid tracks. The pills moved when controls hid and returned. The hidden state also removed the pills' background, reducing contrast over bright video scenes.

## Root causes

- The preview used `z-index: 5` without reserving a higher stacking level for the pill row.
- The touch-specific thumbnail rule showed the frame without changing the foreground treatment.
- The hidden-state CSS removed grid items instead of preserving their layout space.

## Implemented changes

- The pill row now uses `position: relative` and `z-index: 6`, above the seek preview's `z-index: 5`.
- On desktop, the Next label and icon switch to white with a text/drop shadow only while the thumbnail is visible on hover. With no thumbnail, the dark label remains on the light pill.
- On coarse-pointer/touch devices, the Next label and icon use the contrasting white treatment because the thumbnail is always displayed there.
- The Next text gets a compact dark backing only behind the label, while the icon uses a subtle shadow. This preserves most of the thumbnail while keeping the text readable on bright frames.
- Hidden seek and control rows now use `visibility: hidden` and `opacity: 0`, preserving their grid tracks and the pill row's position.
- Skip and Next retain a translucent dark background and a subtle border while the main control bar is hidden.
- Pills remain clickable while playback controls are merely hidden. In locked mode, the pill row becomes invisible and non-interactive, and both click handlers independently reject actions while the lock is active. The separate Unlock button is unaffected.

## Verification

The source-level checks should cover these states:

- Desktop: hover the seek bar near the end of an episode with a next episode available. The preview must render behind the pill row, while the Next pill remains clickable.
- Desktop: move the pointer away from Next. Its thumbnail hides and the dark label remains legible on the light pill.
- Android/touch: the Next thumbnail stays visible and its label/icon remain white and readable.
- Hidden controls: wait for the bar to hide, then reveal it. The Skip / Next row must keep the same vertical position and retain its dark translucent background.
- No Next thumbnail metadata: the button must still use its normal light-pill/dark-label treatment on desktop.
- No Next episode or no active Skip range: the corresponding hidden buttons must not leave empty visible controls.
- Player lock: Skip and Next must disappear from keyboard focus and reject pointer/keyboard activation, while Unlock remains usable.

**Status:** CSS and player click-handler fixes are committed in PR #51. Windows and Android builds pass. Actual desktop and Android visual checks have not yet been performed.
