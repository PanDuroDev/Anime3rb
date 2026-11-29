# Skip and Next pills collide with the seek preview and lose contrast

**Severity:** P2 — the episode-navigation controls are the least readable controls in the player
**Area:** Player overlay layout, Skip / Next presentation
**Files:** `src/components/Player.tsx`, `src/styles/player.css`, `src/styles/responsive.css`

## Problem

The Skip and Next pills share the bottom overlay with the seek bar, and the presentation breaks in three ways.

### 1. The hover preview covers the pills

`.hover-frame` is anchored at `bottom: calc(100% + 1px)` of the seek bar with `z-index: 5` (`player.css:297-303`). The seek bar sits in the grid row directly below the pill row (`Player.tsx:740-818`), so the frame preview is drawn on top of the Skip and Next buttons. Hovering the last 20 seconds of the seek bar — exactly when Next becomes useful — paints the preview over it. The frame has `pointer-events: none`, so the pill still receives the click, but it is invisible while the user aims at it.

### 2. The Next thumbnail is permanently shown on touch and the label is unreadable

`@media (hover: none), (pointer: coarse) { .pill.next .thumb { display: block } }` (`responsive.css:76`) keeps the thumbnail behind the label for the whole episode on a phone. The label keeps the pill's own colour, `#0f0f0f` (`player.css:187`), while `.thumb::after` lays a `rgba(0, 0, 0, 0.22) → 0.58` gradient over it (`player.css:215-220`). The result is near-black text on a darkened frame. On desktop the same combination appears on hover (`player.css:222-223`).

### 3. The pills lose their background when the bar hides, and move when it returns

`.player.hide .controls .pills .pill { background: transparent; color: #f1f1f1 }` (`player.css:133-138`). During playback the only persistent affordance is white text floating directly on the video; over a bright scene it disappears. The pills are also the first grid row of `.controls` (`player.css:100-112`), which is anchored at `bottom: 0` and grows upward. When `.seek-wrap` and `.row` are set to `display: none` while hidden (`player.css:119-122`), the pill row drops by roughly their combined height, then jumps back up when the bar is revealed. A user who taps a pill as the bar appears can hit it in a different place than where it was drawn.

## Why it happens

The three elements were styled independently: the preview was raised above the seek bar without considering the row above it, the coarse-pointer rule was added to make Next recognisable on touch without adjusting the label colour, and the hidden state was implemented by removing rows from the grid rather than by fading the overlay.

## Impact

- On phones, Skip and Next are the primary interactions during an intro or outro, and they are the hardest controls to read.
- On desktop, the Next pill is obscured exactly when it becomes available.
- The vertical jump makes the pill row feel unstable and causes mis-taps at the moment of reveal.

## Suggested direction

Reserve a lane for the pills that the preview cannot cover (raise the pill row's stacking order or anchor the preview above the pill lane), give the Next label a readable treatment whenever a thumbnail is shown, keep a translucent pill background while the bar is hidden, and reveal the bar without reflowing the pill row.

## How to verify

- Desktop: hover the last 20 seconds of the seek bar with a next episode available — the preview covers the Next pill.
- Android: the Next pill shows a dark frame behind near-black text, and the row shifts vertically each time the bar appears or disappears.
