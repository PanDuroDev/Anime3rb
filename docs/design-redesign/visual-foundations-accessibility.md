# Visual Foundations and Accessibility Specification

**Status:** Review proposal; not approved for implementation  
**Issue:** [#244 — Specify visual foundations, control sizing, and accessibility](https://github.com/PanDuroDev/Anime3rb/issues/244)  
**Parent product brief:** [#242 — Plan an adaptive macOS-inspired redesign](https://github.com/PanDuroDev/Anime3rb/issues/242)  
**Related layout boundary:** [#243 — Define adaptive desktop, tablet, and phone layouts](https://github.com/PanDuroDev/Anime3rb/issues/243)  
**Audit baseline:** `main` at `ee2003270debc041e48a457a3fd2dff937f3e7f4` (release 0.6.4)  
**Prepared:** 2026-12-10

> This document is a design specification, not an implementation or a claim of WCAG conformance by the running application. Token contrast values are calculated from the proposed opaque sRGB color pairs below. Runtime rendering, focus behavior, zoom, hit rectangles, device scaling, Arabic shaping, and media overlays still require implementation and device verification.

## 1. Decisions and scope

### Decisions proposed for review

1. Keep the application’s visual identity neutral and restrained. Use monochrome accents for ordinary actions and selection; reserve restrained green, amber, and red for success, warning, and error meaning only. Do not introduce Apple system-blue as the application accent.
2. Keep shared buttons, icon buttons, fields, selects, switches, and menus square-first. Use a 0px shared control/surface radius. Rounded geometry is reserved for content that has a semantic reason for it, such as an avatar or a circular progress indicator, not applied indiscriminately to controls.
3. Define theme-semantic tokens once, with separate light and dark values. Components consume semantic roles such as surface, text, border, focus, and status instead of embedding screen-specific colors.
4. Separate visible glyph/artwork size from the clickable rectangle. Proposed WebView targets are 32×32 CSS px minimum for desktop pointer controls and 48×48 CSS px for touch controls; these are project targets, not conversions of pt or dp.
5. Preserve the existing one-meaningful-surface principle from #242. Prefer spacing, type hierarchy, connected rows, and subtle separators over nested cards and stacked outlines.
6. Preserve the player as an isolated styling subsystem. It is not automatically rethemed by the application token proposal in this document.
7. Do not specify screen composition, navigation destinations, or responsive layout transitions here. Those decisions belong to #243.

### Out of scope

No React, TypeScript, CSS, Rust, Kotlin, native configuration, tests, routing, screen redesign, navigation redesign, player behavior changes, proprietary font files, copied Apple assets, or native Liquid Glass implementation are included in this issue or its PR.

## 2. Main-branch audit

The following is a source audit of the pinned baseline commit, not an on-device usability test.

| Area | Observed baseline | Design implication |
|---|---|---|
| Global theme | foundation.css defines a near-monochrome dark palette (#090909 / #111111 / #181818 / #202020) and a neutral light palette (#FFFFFF / #F7F7F7 / #EEEEEE), with white/dark text and a monochrome accent. | Retain the neutral direction; give each role a semantic name and measure all foreground/background pairings. |
| Shared shape | Foundation radius tokens are 0px, but individual modules still contain 50%, 6px, 8px, 14px, and pill radii. | Shared interactive controls should consistently use square-first shape tokens. Keep exceptions semantic and explicit. |
| Sizing | Foundation has 32/36/40/44/48px control-height tokens, but multiple controls use literal dimensions. Catalogue actions and episode status buttons include 34×34px targets. | Standardize shared primitive targets and record visual size separately from hit area. |
| Navigation/account controls | Main topbar navigation and account controls use 44×44px CSS boxes. The search action inside the search field uses 32×32px. | Do not assume every control currently meets the mobile target merely because some controls use the 44px token. |
| Menus | Account menu items currently use a 38px minimum height. Their focus-visible rule suppresses the outline and changes only the border/background. | A menu focus state must have a persistent, measurable indicator; hover styling is not a replacement for keyboard focus. |
| Catalogue | Base rail arrows are 34×34px; the later catalog.css rule changes catalogue/home rail arrows to 36×36px. The rail remove action is 34×34px and appears on hover/focus, with a coarse-pointer rule making it visible on touch. | Make touch actions visible without hover and enlarge only the interactive rectangle where possible. Check adjacent action overlap. |
| Episode actions | Episode watched-state action is 34×34px. The episode play target occupies the larger tile/row. | Keep play and watched-state actions independently focusable and non-overlapping. |
| Settings | The settings switch wrapper is at least 56×48px while its visible track is 44×24px. | This is a useful example of a compact visual control inside a larger hit area. Retain the distinction. |
| CSS ownership | styles.css imports catalog.css after settings.css and several other screen styles. Several modules also restate primitive dimensions and states. | Later implementation should establish one owner for shared primitives and remove superseded definitions rather than append more late overrides. |
| Reduced motion | foundation.css already contains a prefers-reduced-motion rule that reduces animation and transition durations. | Preserve it as a baseline, then verify every interaction and the player independently; the presence of the rule alone is not proof of complete support. |
| Player | foundation.css scopes legacy playback colors and shape variables under .player, with a separate light-theme mapping. player.css owns playback presentation. | Keep this boundary intact. Do not silently route player controls through the new application accent, surface, radius, or type tokens. |
| Arabic and mixed scripts | The global font stack prefers IBM Plex Sans Arabic with Arial/Tahoma/system fallbacks; the body currently declares LTR direction. | Preserve the font preference, but locale direction, logical alignment, and mixed-script isolation must be verified in the later layout/accessibility implementation. |

### Existing contrast risks measured from the baseline

These examples are measured from the current CSS values, not estimates:

| Current pair | Ratio | Interpretation |
|---|---:|---|
| Dark strong border #555555 against panel #181818 | 2.38:1 | Below the 3:1 non-text contrast target when this border is the visual information needed to identify a control or state. |
| Light strong border #999999 against panel #EEEEEE | 2.46:1 | Below the 3:1 non-text contrast target in that use. |
| Dark account-menu focus border #303030 against panel #181818 | 1.35:1 | Too weak to be the sole focus indicator. The current menu rule suppresses the outline. |
| Light account-menu focus border #D4D4D4 against panel #EEEEEE | 1.28:1 | Too weak to be the sole focus indicator. The current menu rule suppresses the outline. |

A subtle separator can remain below 3:1 when it is decorative and is not necessary to identify a control or state. The same low-contrast value must not be reused as the only control boundary or focus indicator.

## 3. Semantic design tokens

The values below are candidate semantic tokens for review. They preserve the neutral palette direction in #242 and make the state colors more explicit. They are not CSS changes in this PR.

### 3.1 Color tokens

| Semantic token | Light theme | Dark theme | Intended use | Contrast dependency |
|---|---|---|---|---|
| color.bg.canvas | #FFFFFF | #090909 | Main app/window canvas | Primary text |
| color.surface.default | #F7F7F7 | #111111 | Main surfaced groups and panels | Primary and secondary text |
| color.surface.raised | #EEEEEE | #181818 | Raised panel, menu, and dialog surface | Primary, secondary, placeholder text |
| color.surface.subtle | #E5E5E5 | #202020 | Quiet grouping, selected-row support, input-adjacent surface | Muted text and strong boundaries |
| color.text.primary | #151515 | #F5F5F5 | Headings, body copy, primary labels | Canvas, default, and raised surfaces |
| color.text.secondary | #545454 | #C0C0C0 | Supporting copy and descriptions | Default and raised surfaces |
| color.text.muted | #595959 | #B3B3B3 | Metadata and secondary labels | Subtle surface |
| color.text.placeholder | #666666 | #B3B3B3 | Input placeholders; never use as the only field label | Light field #FFFFFF / dark field #181818 |
| color.text.disabled | #686868 | #8C8C8C | Disabled labels/icons | Subtle surface; voluntarily kept readable even though inactive controls are exempt from the WCAG contrast criteria |
| color.accent.default | #151515 | #F5F5F5 | Primary action surface and neutral emphasis | Inverted accent foreground |
| color.accent.foreground | #FFFFFF | #090909 | Text/icons on the accent surface | Accent default |
| color.accent.hover | #303030 | #E0E0E0 | Hover/pressed-adjacent neutral surface | White foreground in light; #090909 foreground in dark |
| color.selection.surface | #E5E5E5 | #303030 | Selected row, selected filter, selected control surface | Selected foreground |
| color.selection.foreground | #151515 | #F5F5F5 | Content within selected surfaces | Selection surface |
| color.border.subtle | #D4D4D4 | #303030 | Decorative separators only | Not a control boundary or focus indicator |
| color.border.strong | #767676 | #777777 | Required control boundary or meaningful state boundary | Adjacent default/raised/subtle surface |
| color.focus.ring | #151515 | #F5F5F5 | Keyboard focus outline | Adjacent default and raised surfaces |
| color.status.success.foreground | #176B3A | #A4E6B6 | Success label/icon | Success background |
| color.status.success.background | #EAF6EE | #183123 | Success notice/badge background | Success foreground |
| color.status.warning.foreground | #805000 | #FFD27A | Warning label/icon | Warning background |
| color.status.warning.background | #FFF4D9 | #352A12 | Warning notice/badge background | Warning foreground |
| color.status.error.foreground | #B42318 | #FF9B9B | Error label/icon | Error background |
| color.status.error.background | #FDEDEA | #381C1C | Error notice/badge background | Error foreground |
| color.progress.track | #D4D4D4 | #383838 | Progress track | Accent fill |
| color.overlay.artwork.scrim | rgba(0,0,0,0.82) | rgba(0,0,0,0.82) | Caption strip over variable artwork only | White caption text; theoretical worst-case calculation below |

**Rules**

- Normal actions, selection, and focus remain monochrome. Green, amber, and red communicate status only; never use them as decorative brand accents.
- A selected/active state must also have a shape, icon, text, border, or semantic state change. Color alone must not communicate status.
- Use border.subtle only where the separator is decorative. Where a border is necessary to perceive a control or state, use border.strong or another measured indicator.
- Disabled controls are exempt from WCAG contrast requirements, but the proposal retains at least 4.5:1 for the example disabled text pairs to avoid unnecessarily faint labels. Do not apply opacity to an entire control without checking the composited text and icon contrast.
- Artwork is variable content. Put text on a controlled scrim/solid caption strip instead of assuming the poster or video frame will provide a stable background. The player remains independently scoped.
- Translucent materials are optional and limited to a restrained topbar/overlay. Provide an opaque surface fallback. Never rely on an unmeasured image, blur, or translucent layer as the only contrast protection. This is not a Liquid Glass requirement.

### 3.2 Measured contrast results for the proposed colors

Ratios below were calculated using the WCAG relative-luminance contrast formula on the opaque sRGB pairs shown. They describe the proposed token values, not rendered app screenshots.

| Theme | Foreground | Background | Measured ratio | Applicable target | Result |
|---|---|---|---:|---:|---|
| Dark | #F5F5F5 primary | #090909 canvas | 18.26:1 | 4.5:1 normal text | Pass |
| Dark | #F5F5F5 primary | #111111 default surface | 17.32:1 | 4.5:1 normal text | Pass |
| Dark | #F5F5F5 primary | #181818 raised surface | 16.29:1 | 4.5:1 normal text | Pass |
| Dark | #C0C0C0 secondary | #181818 raised surface | 9.76:1 | 4.5:1 normal text | Pass |
| Dark | #B3B3B3 placeholder | #181818 field | 8.47:1 | 4.5:1 normal text | Pass |
| Dark | #B3B3B3 muted | #202020 subtle surface | 7.77:1 | 4.5:1 normal text | Pass |
| Dark | #8C8C8C disabled | #202020 subtle surface | 4.85:1 | Voluntary readability target; inactive-control contrast is exempt | Pass (advisory) |
| Dark | #090909 accent foreground | #F5F5F5 accent | 18.26:1 | 4.5:1 normal text | Pass |
| Dark | #090909 accent foreground | #E0E0E0 hover | 15.08:1 | 4.5:1 normal text | Pass |
| Dark | #F5F5F5 selected foreground | #303030 selected surface | 12.11:1 | 4.5:1 normal text | Pass |
| Dark | #F5F5F5 focus ring | #111111 default surface | 17.32:1 | 3:1 meaningful non-text indicator | Pass |
| Dark | #F5F5F5 focus ring | #202020 subtle surface | 14.94:1 | 3:1 meaningful non-text indicator | Pass |
| Dark | #777777 strong border | #111111 default surface | 4.22:1 | 3:1 meaningful control boundary | Pass |
| Dark | #777777 strong border | #202020 subtle surface | 3.64:1 | 3:1 meaningful control boundary | Pass |
| Dark | #A4E6B6 success | #183123 success background | 9.70:1 | 4.5:1 normal text | Pass |
| Dark | #FFD27A warning | #352A12 warning background | 9.89:1 | 4.5:1 normal text | Pass |
| Dark | #FF9B9B error | #381C1C error background | 7.71:1 | 4.5:1 normal text | Pass |
| Dark | #F5F5F5 progress fill | #383838 progress track | 10.76:1 | 3:1 meaningful graphical indicator | Pass |
| Light | #151515 primary | #FFFFFF canvas | 18.26:1 | 4.5:1 normal text | Pass |
| Light | #151515 primary | #F7F7F7 default surface | 17.05:1 | 4.5:1 normal text | Pass |
| Light | #151515 primary | #EEEEEE raised surface | 15.74:1 | 4.5:1 normal text | Pass |
| Light | #545454 secondary | #F7F7F7 default surface | 7.07:1 | 4.5:1 normal text | Pass |
| Light | #666666 placeholder | #FFFFFF field | 5.74:1 | 4.5:1 normal text | Pass |
| Light | #595959 muted | #EEEEEE raised surface | 6.04:1 | 4.5:1 normal text | Pass |
| Light | #686868 disabled | #EEEEEE raised surface | 4.80:1 | Voluntary readability target; inactive-control contrast is exempt | Pass (advisory) |
| Light | #FFFFFF accent foreground | #151515 accent | 18.26:1 | 4.5:1 normal text | Pass |
| Light | #FFFFFF accent foreground | #303030 hover | 13.20:1 | 4.5:1 normal text | Pass |
| Light | #151515 selected foreground | #E5E5E5 selected surface | 14.50:1 | 4.5:1 normal text | Pass |
| Light | #151515 focus ring | #FFFFFF canvas | 18.26:1 | 3:1 meaningful non-text indicator | Pass |
| Light | #151515 focus ring | #EEEEEE raised surface | 15.74:1 | 3:1 meaningful non-text indicator | Pass |
| Light | #767676 strong border | #F7F7F7 default surface | 4.24:1 | 3:1 meaningful control boundary | Pass |
| Light | #767676 strong border | #EEEEEE raised surface | 3.91:1 | 3:1 meaningful control boundary | Pass |
| Light | #176B3A success | #EAF6EE success background | 5.91:1 | 4.5:1 normal text | Pass |
| Light | #805000 warning | #FFF4D9 warning background | 6.26:1 | 4.5:1 normal text | Pass |
| Light | #B42318 error | #FDEDEA error background | 5.78:1 | 4.5:1 normal text | Pass |
| Light | #151515 progress fill | #D4D4D4 progress track | 12.32:1 | 3:1 meaningful graphical indicator | Pass |

**Artwork calculation:** white caption text over an 82%-opaque black scrim composited on a worst-case pure-white artwork pixel produces approximately #2E2E2E behind the text, giving 13.58:1. This validates that specific theoretical overlay composition only. It does not validate every poster, crop, gradient stop, animation frame, or player overlay. Actual overlay rectangles must be tested against representative bright and dark media during implementation.

**Large text:** every normal-text pair above also exceeds the 3:1 large-text threshold. Large text is not a reason to weaken the chosen token values.

**Non-text boundary:** the strong-border and focus pairs are measured against the adjacent surfaces listed. A thin anti-aliased one-pixel stroke can appear weaker than its nominal hex ratio; use sufficient stroke thickness/area and verify actual rendered pixels. Decorative separators are excluded only when they are not needed to identify a component or state.

### 3.3 Calculation method and limits

Use the WCAG contrast calculation:

1. Convert each sRGB channel to a linear-light value.
2. Calculate relative luminance: 0.2126 R + 0.7152 G + 0.0722 B.
3. Calculate (lighter luminance + 0.05) / (darker luminance + 0.05).

The table uses opaque hexadecimal pairs. Alpha colors must be composited over their actual background before the ratio can be calculated. Blur, gradients, images, video frames, opacity, native rendering, and anti-aliasing can change the effective result.

The contrast table therefore establishes that the proposed base token pairs are mathematically viable. It does **not** establish that every screen, badge, disabled state, focus state, or media overlay currently passes. Those need rendered-state testing after implementation.

## 4. Typography, spacing, shape, elevation, and motion tokens

### 4.1 Typography

| Token | Proposed value | Usage |
|---|---|---|
| font.family.app | IBM Plex Sans Arabic, Arial, Tahoma, system-ui, sans-serif | Preserve the current Arabic-capable preference and local fallbacks. Do not bundle proprietary Apple fonts. |
| font.size.xs | 12px | Dense metadata only; not long descriptions or essential helper text. |
| font.size.sm | 13px | Secondary labels and menu metadata. |
| font.size.md | 14px | Compact control labels and supporting text. |
| font.size.base | 16px | Default body/input text. |
| font.size.lg | 17px | Emphasized body text. |
| font.size.xl | 19px | Small section headings. |
| font.size.2xl | 24px | Page/section headings. |
| font.size.display | 32px | Large page title where space permits. |
| font.weight.regular | 400 | Body text. |
| font.weight.medium | 500 | Control labels and emphasis. |
| font.weight.semibold | 600 | Section headings and prominent labels. |
| font.weight.bold | 700 | Strong headings and short emphasis. |
| line-height.tight | 1.35 | Short labels and headings. |
| line-height.normal | 1.6 | Standard reading and controls. |
| line-height.relaxed | 1.85 | Longer Arabic/English descriptions and help text. |

Keep essential text at a readable size. A 12px token is not permission to shrink required labels; its use should be limited to genuinely secondary metadata and reflowed or enlarged when needed. Avoid light/thin weights for small Arabic text.

### 4.2 Spacing and layout dimensions

| Token | Value | Role |
|---|---:|---|
| space.1 | 4 CSS px | Tight icon/text spacing |
| space.2 | 8 CSS px | Control internal gaps and target spacing |
| space.3 | 12 CSS px | Compact group spacing |
| space.4 | 16 CSS px | Default component spacing |
| space.5 | 24 CSS px | Section spacing |
| space.6 | 32 CSS px | Large group spacing |
| space.7 | 48 CSS px | Major section separation |
| space.8 | 64 CSS px | Page-level spacing |
| control.height.compact | 32 CSS px | Compact desktop icon-control baseline only |
| control.height.standard | 36–40 CSS px | Standard desktop controls |
| control.height.large | 44 CSS px | Prominent desktop/form controls |
| control.height.touch | 48 CSS px | Touch target minimum proposal |

For touch controls, 48px is the proposed **CSS hit-area** minimum, not necessarily the visible control height. The surrounding row can be taller, and the visible icon can remain smaller.

### 4.3 Shape and elevation

| Token | Light | Dark | Rule |
|---|---|---|---|
| shape.control | 0px | 0px | Buttons, icon buttons, fields, selects, switches, menus |
| shape.surface | 0px | 0px | Shared panels and content surfaces |
| shape.card | 0px | 0px | Keep card hierarchy restrained and square-first |
| shape.avatar | 50% | 50% | Only for profile/avatar semantics |
| shape.pill | 999px | 999px | Only where a true capsule/track is semantically appropriate; not the default button shape |
| elevation.none | none | none | Default cards, connected rows, ordinary controls |
| elevation.popover | 0 8px 24px rgba(0,0,0,0.12) | 0 8px 24px rgba(0,0,0,0.32) | Menus/dialogs that must separate from content |

Do not combine a card background, border, radius, and shadow on every wrapper. One meaningful surface per semantic group remains the default. Use a connected list with subtle dividers for repeated settings, episodes, and account rows.

### 4.4 Selective material and motion

| Token | Proposed value | Reduced-motion behavior |
|---|---|---|
| material.topbar | Light rgba(255,255,255,0.92); dark rgba(9,9,9,0.92), with opaque surface fallback | No animated blur/material transition required |
| motion.fast | 120ms ease-out | Immediate state change |
| motion.normal | 180ms ease-out | Immediate state change |
| motion.emphasis | 240ms ease-out | No scaling/parallax; preserve state feedback |
| motion.scroll | Native smooth scrolling only when motion is allowed | Use auto/instant scrolling |
| motion.reduced | Disable non-essential transitions, animated transforms, parallax, and auto-scrolling | Keep progress/status changes understandable without animation |

The existing global prefers-reduced-motion rule is a useful baseline, not proof that all nested components comply. Any later implementation must test menus, dialogs, catalogue motion, notices, page transitions, and playback independently.

## 5. Control sizing and hit-area matrix

### 5.1 Platform reference units

These are authoritative platform references. They are deliberately not converted into CSS pixels.

| Platform | Default/recommended control or touch target | Minimum/reference | Unit |
|---|---:|---:|---|
| macOS | 28×28 | 20×20 | Apple pt |
| iOS / iPadOS | 44×44 | 28×28 | Apple pt |
| Android | 48×48 recommended | 48×48 recommended | Android dp; Google also advises about 8dp spacing between separate targets |

Apple HIG lists 28×28pt default / 20×20pt minimum for macOS and 44×44pt default / 28×28pt minimum for iOS and iPadOS. Android Accessibility recommends at least 48×48dp and suggests 8dp or more between touch targets. iOS/iPadOS are design references only: #242 records Android as the configured mobile target and does not establish a current iOS build/release path.

### 5.2 WebView CSS targets

| Input mode | Project target | Why |
|---|---:|---|
| Desktop pointer | 32×32 CSS px minimum for standalone icon controls; 36–40px is preferred where space permits | Exceeds WCAG 2.2 AA 2.5.8's 24×24 CSS px minimum and sits within #242's proposed 28–32px range. |
| Touch / hybrid touch | 48×48 CSS px minimum hit area | A conservative WebView project target. Verify the actual Android dp/iOS pt behavior on configured devices; do not treat 48 CSS px as 48dp or 48pt. |
| Dense inline text link | Natural line box; provide adequate spacing and a separate larger equivalent target where appropriate | Inline targets have a specific WCAG target-size exception; do not create overlapping invisible hitboxes. |
| Adjacent undersized targets | Avoid undersized targets; where unavoidable, verify the WCAG spacing exception | Each undersized target's 24px-diameter spacing circle must not intersect another target/circle. |

WCAG 2.2 AA 2.5.8 requires 24×24 CSS px or its defined spacing/equivalent exceptions. WCAG 2.2 AAA 2.5.5 uses 44×44 CSS px. The 48px touch target above is a project proposal, not a claim that WCAG AA requires 48px.

CSS px, Apple pt, and Android dp are different logical units. Device pixel ratio, WebView viewport scale, OS configuration, and actual hit-test rectangles determine the physical result. Never write “48 CSS px equals 48dp” or “44 CSS px equals 44pt”.

### 5.3 Component matrix

The visual column describes visible artwork, not the clickable rectangle. CSS dimensions below are design targets unless specifically identified as current source dimensions. No physical device measurement has been performed for this issue.

| Control/component | Visible size | Desktop hit area | Touch hit area | Desktop pointer expectation | Touch expectation | Keyboard/focus behavior | Platform reference | Evidence status |
|---|---|---:|---:|---|---|---|---|---|
| Toolbar/window app controls | 14–18px icon | 32×32 CSS px; native OS controls remain platform-owned | 48×48 CSS px for app-owned actions | Clear hover feedback; no enlarged artwork needed | Keep all app-owned actions visible and comfortably separated | Tab order; accessible name; visible focus; native window controls remain native | macOS 28/20pt; Android 48dp; iOS 44/28pt | Proposed target; native and device hitboxes pending |
| Primary navigation action | 18–20px icon | 32×32 CSS px minimum; row may be taller | 48×48 CSS px minimum | Hover optional, focus persistent | Never rely on hover | Button/link semantics; expanded state where applicable; Enter/Space | Platform references above | Current menu button is 44×44 CSS px; target is a proposal |
| Search field/action | 16–18px icon; text at least 16px | Field 40–44px high; inner icon action 32×32 CSS px | Field 48px high; inner action gets a 48×48px hitbox where separately actionable | Entire field usable; focus border/ring clear | Entire field usable without precision tapping | Label; predictable Tab order; Escape behavior for suggestions/clear action | Android 48dp; Apple control sizes | Current search surface uses 44px minimum and a 32×32px inner action; touch rectangle pending |
| Catalogue/poster card | Artwork retains its aspect ratio; typical card width remains content-driven | Full card link is the target; secondary action 32×32px minimum | Full card link; each secondary action 48×48px | Secondary actions may gain hover feedback but are not hidden from keyboard | Action is visible without hover; separate action targets must not overlap | Card link and its actions are separate focus stops only when independently actionable | 24px WCAG AA minimum; 48px CSS touch proposal | Current rail remove action is 34×34px; touch and collision verification pending |
| Episode tile/play action | Artwork/content-sized tile; no forced icon enlargement | Full play region; independent action 32×32px minimum | Full play region; independent action 48×48px | Separate play and watched-state focus | Watched-state action stays visible and does not overlap play target | Distinct accessible names and focus states for play and watched-state action | Android 48dp; WCAG 24px AA | Current watched toggle is 34×34px; tile play regions vary (grid/sidebar) |
| Filters/sort controls | 14–16px label/icon | 32×32px minimum; 36px preferred | 48×48px | Hover optional; selected state persistent | Wrap/reflow rather than compressing targets | Native button/checkbox/select semantics; pressed/checked state | WCAG 24px AA; Android 48dp | No single canonical current primitive; implementation audit pending |
| Pagination | 16px icon or compact text | 32×32px minimum; 36px preferred | 48×48px | Previous/next state is explicit | Keep distinct targets with spacing | Button labels include destination/action; disabled state semantic | WCAG 24px AA; Android 48dp | Current ghost controls use 36px minimum in shared styles; per-screen audit pending |
| Settings switch | Track about 44×24px; thumb about 16px | Hitbox 48×40px minimum | Hitbox 48×48px minimum | Entire label/control row can activate only if semantics remain unambiguous | Do not target only the small thumb | Native checkbox or role=switch; accessible name and aria-checked state | Android 48dp; Apple control sizes | Current wrapper is 56×48px and track 44×24px; source dimensions observed |
| Select/combobox | 14–16px label/icon | 40px high | 48px high | Whole field opens; clear focus and open state | Whole field opens; menu items remain comfortably spaced | Proper label, expanded/selected state, arrow-key interaction where applicable, Escape closes | Android 48dp; Apple control sizes | Current per-screen dimensions are not centralized; audit pending |
| Menu/popover item | 14–16px text/icon | 40px row height | 48px row height | Pointer hover is supplementary | No hover-only visibility or actions | Menu semantics only when keyboard model is implemented; arrows/Home/End/Escape as applicable; focus remains visible | WCAG 2.5.8; Android 48dp | Current account menu item is 38px minimum; focus treatment is a measured risk |
| Dialog actions | 14–16px text/icon | 40px high | 48px high | Clear primary/secondary distinction | Buttons do not crowd or overlap | Dialog name; initial focus; contained focus when modal; Escape when safe; return focus to trigger | Platform references above | Dialog-specific dimensions and focus lifecycle require runtime audit |
| Account/profile control | Avatar artwork 28–36px | Button hit area 40×40px minimum | 48×48px minimum | Avatar/image size independent from target | Full tile/action target; no hover-only action | Accessible name includes profile/account context; current selection exposed | Apple 28/20pt macOS and 44/28pt iOS; Android 48dp | Current account-menu toggle is 44×44px; profile tiles vary |
| Watch navigation | 16–18px icon; compact label | 36×36px minimum | 48×48px | Previous/next episode state explicit | Keep reachable without hover | Button labels describe destination; preserve logical focus order | WCAG 24px AA; Android 48dp | Current back action is 36×36px; adjacent nav requires screen verification |
| Player controls | 16–20px local player glyphs | 36–40px local target | 48px preferred | Player-specific focus/hover behavior | Preserve local touch layout and scrub/seek behavior | Player-specific keyboard and focus audit; do not inherit app controls blindly | Platform references above | Player-only CSS: 36px desktop; responsive rules include 48px and a later 44px phone override; separate audit required |

### Hit-area collision rules

- The hit rectangle is the actual element receiving pointer/touch input, including any expanded transparent region. Measure it, not just the icon or border box shown in a design mock.
- Never expand two neighboring invisible targets into one another. If a 48px target cannot fit, adjust spacing/layout or provide a larger equivalent target.
- A card link must not swallow an independent favorite/remove/watch-state button. Define distinct rectangles and distinct focus stops.
- Do not make catalogue, episode, or account actions appear only on hover. Keep touch-visible actions and keyboard-visible focus.
- On Android, verify both the WebView's CSS rectangle and the native dp target; on macOS/iOS, verify actual native/web hit regions against Apple pt guidance. The design proposal is not a substitute for device inspection.

## 6. Component-to-token mapping

| Shared primitive | Semantic mapping | State and accessibility contract |
|---|---|---|
| Primary button | accent.default + accent.foreground; accent.hover for hover/pressed variation | Visible text/icon label; disabled state uses semantic disabled state, not opacity-only ambiguity; focus ring remains separate from hover |
| Secondary button | surface.default or surface.raised + text.primary + border.strong where the boundary is needed | Hover may adjust surface, but focus uses focus.ring; square corners |
| Quiet/icon button | Transparent or surface.subtle; text.primary; focus.ring | Icon artwork stays 16–20px; hit target is 32px desktop / 48px touch; icon-only action needs an accessible name |
| Text field | surface.raised/default + text.primary + text.placeholder + border.strong on focus | Persistent programmatic label; placeholder is not a label; focus indicator must not be suppressed |
| Select/combobox | Same field surface and text tokens | Name, expanded/selected state, keyboard operation, and visible focus |
| Switch | surface.subtle off-state; accent.default on-state; contrasting thumb | Accessible name and checked state; pair shape/position/icon or text with color |
| Badge | Neutral surface for ordinary metadata; status foreground/background only for semantic state | Never encode status only by hue; retain readable text or a recognizable icon |
| Menu/popover | surface.raised + text.primary + border.strong when needed + elevation.popover | Focusable items; visible keyboard focus; predictable Escape and focus return |
| Dialog | surface.default/raised + primary text + measured boundary | Name/description; focus entry, containment when modal, safe close behavior, and focus restoration |
| Notice/toast | status foreground/background pair; icon plus text | Do not rely on color alone; keep enough time to read or provide persistent access for important notices |
| Empty/loading/error | text.secondary; progress.track/accent; error/warning pair only when applicable | Expose status to assistive technology; do not announce repeated progress every animation frame |
| Artwork caption | white text over a measured, sufficiently opaque scrim | Caption region must be controlled; re-test representative bright/dark images |
| Player controls | Explicit local player variables/mapping inside the player subsystem | Not automatically mapped to app accent, app radius, or app typography; separate contrast and focus verification |

## 7. Accessibility behavior specification

### Keyboard and focus

- Every action must be reachable by keyboard in a predictable DOM order. Use native buttons, links, inputs, and selects where their semantics fit.
- Tab and Shift+Tab move through interactive controls in reading order. Do not use positive tabindex values to construct a visual order.
- Enter activates links/buttons; Space activates buttons and toggles where expected. Inputs retain their native text-editing behavior.
- Use arrow keys, Home, and End only for composite controls that implement the corresponding menu/listbox/radio interaction model. Do not make ordinary page navigation require arrow keys.
- Escape closes the topmost dismissible menu/popover/dialog when safe and returns focus to the invoking control. Modal dialogs keep focus within the modal while open and restore it when closed.
- Provide a persistent visible focus indicator. Proposed base treatment: 2px outline using focus.ring with 2px offset. Verify the ring against every adjacent surface and ensure overflow/clipping containers do not cut it off.
- A hover state is not a focus state. Do not remove the outline unless an equally visible, measured focus indicator replaces it.
- Keep focus order stable when responsive layouts reflow or move secondary actions into menus.

### Semantics and state

- Icon-only controls need a concise accessible name describing the action and, where necessary, its object/context.
- Use native semantic elements first. For custom toggles, expose role/state correctly (for example, a switch with aria-checked); for pressed buttons use aria-pressed; for current navigation use aria-current.
- Expand/collapse controls expose aria-expanded and a relationship to the controlled region where appropriate.
- Keep error text associated with its field; announce asynchronous success/error status without relying only on color or a transient animation.
- Do not mark decorative artwork or separators as controls. Do not make nested interactive elements share one ambiguous hit rectangle.

### Color independence and status

- Color must never be the only distinction for watched/unwatched, selected/unselected, success/warning/error, enabled/disabled, or current/next state.
- Pair state color with text, a recognizable icon, shape/position change, border, or programmatic state.
- Check hover, selected, pressed, focus, disabled, loading, and error states separately. A passing default-state color pair says nothing about an unmeasured state.

### Text scaling and reflow

- Support text resize/zoom to 200% without loss of content or functionality, consistent with WCAG 2.2 1.4.4.
- Prefer rem/em or content-driven sizing for text and containers. Fixed heights must not clip enlarged labels, Arabic diacritics, mixed-script strings, or validation messages.
- Allow rows, controls, dialogs, menus, and settings content to grow or wrap. Vertical scrolling is acceptable; clipped text and hidden actions are not.
- Test fields and their labels at 200%, not only static body copy. Test every viewport/layout variant after zoom because breakpoints may change.

### Arabic and mixed Arabic/Latin text

- Keep IBM Plex Sans Arabic at the top of the existing font stack, with the current local fallback family. Do not require proprietary font files.
- Arabic shaping, joining, diacritics, punctuation, and line-height must be inspected using actual Arabic UI strings. Do not infer Arabic legibility from English-only specimens.
- Apply direction and alignment semantically for the active locale and use logical layout properties (inline-start/end, margin-inline, padding-inline, text-align:start) instead of hard-coded left/right assumptions.
- Isolate embedded Latin identifiers, URLs, file names, episode codes, timestamps, and technical values with appropriate bidi isolation (for example, an isolated LTR span or bdi with direction auto). Never reverse strings manually or insert arbitrary bidi control characters to repair layout.
- Keep mixed Arabic/Latin punctuation and numerals in the correct reading order. Test long titles, provider names, account labels, error messages, search queries, and numbers.
- This issue does not decide the app-wide direction or navigation model; it defines the typography and bidi requirements that #243 and later implementation must respect.

### Reduced motion

- Honor the operating-system/browser reduced-motion preference using prefers-reduced-motion.
- Remove or minimize non-essential transforms, parallax, animated scaling, smooth auto-scroll, and long transitions. Prefer immediate state changes with clear static feedback.
- Do not hide a state change merely because animation is removed. Loading/progress must remain understandable through a stable label or progress indicator.
- Verify motion in the catalogue, menus, dialogs, notices, skeletons, and player independently. This document does not claim the current player fully inherits the global reduced-motion rule.

### Touch spacing

- Prefer the 48×48 CSS px touch hit area target and maintain visible separation between neighboring controls.
- Use Android's 8dp spacing guidance when inspecting native Android controls; do not copy 8dp into CSS as an equivalent conversion.
- Verify the WCAG AA 24×24 CSS px target-size spacing exception for any intentionally smaller pointer targets. Avoid relying on the exception for primary or frequent actions.
- Re-test overlays, floating controls, card actions, and menus because they are common places for hitboxes to overlap.

## 8. CSS ownership and migration principles

This section defines future ownership boundaries only; it does not request file changes in #244.

| Layer | Ownership | Must not own |
|---|---|---|
| foundation.css | Semantic theme tokens, typography/spacing/shape scales, document defaults, common focus/skip-link baseline, reduced-motion baseline | Screen-specific card dimensions or player retheme |
| Proposed shared-controls.css (future implementation structure) | One canonical definition for shared buttons, icon buttons, fields, selects, switches, badges, menus, popovers, dialogs, and notices | Page composition, screen-specific navigation, or player controls |
| Screen stylesheets | Their screen's layout, content grid, responsive arrangement, and narrowly scoped component composition | Competing global button/input/field/focus primitives |
| player.css and player-scoped compatibility mapping | Player surfaces, controls, menus, local color/radius/type compatibility, playback overlays | Application-wide token ownership |

### Ownership rules

1. A semantic token has one canonical definition in foundation.css. Screen files consume it; they do not redefine it for convenience.
2. A shared primitive has one canonical rule owner. Screen styles may position or size a primitive in a specific layout only when the exception is explicit and documented.
3. When a later migration moves a rule into the shared primitive layer, remove the superseded selector from its former owner. Do not keep both and rely on import order.
4. Do not use a late catalog.css import as a global override layer. The current import order makes this a risk because catalog.css follows settings.css and several other screen styles.
5. Prefer a semantic token change over a broad selector override. When a component genuinely needs a different role, introduce a named semantic variant rather than a more specific selector that silently wins.
6. Keep player variables scoped to .player and its own subsystem. If a future redesign deliberately changes playback visuals, add an explicit compatibility mapping and test both themes, focus, overlays, touch targets, and playback states in a separate review.
7. Keep screen hierarchy aligned with #242: one meaningful surface per group, flat connected rows by default, independent cards only for independent selectable content, and no unnecessary nested cards.

## 9. Verification plan for later implementation

The following items are intentionally not claimed as passed by this planning PR.

| Verification | Required evidence | Status in this issue |
|---|---|---|
| Base theme text contrast | Automated contrast report plus rendered light/dark samples for all shared text roles | Token pairs calculated; runtime pending |
| Non-text contrast | Control boundaries, focus, selected states, progress and meaningful icons measured against adjacent rendered colors | Token pairs calculated; runtime pending |
| State matrix | Default, hover, focus, pressed, selected, disabled, loading, success, warning, error | Pending implementation |
| Artwork overlays | Representative bright and dark poster samples; caption bounds and scrim compositing measured | Theoretical 82% scrim example calculated; actual samples pending |
| Player overlay | Bright/dark frame samples and controls in inline/fullscreen/paused/loading states | Explicitly pending in player subsystem |
| Hit rectangles | Browser/WebView bounding rectangles, adjacent-target collision check, native Android dp and Apple pt inspection | CSS proposals only; device verification pending |
| Keyboard | Full route through all controls with Tab/Shift+Tab, Enter/Space, arrows where appropriate, Escape, modal focus return | Pending runtime test |
| Zoom/text resizing | 200% text enlargement/zoom with no clipped labels, lost controls, or loss of functionality | Pending runtime test |
| Arabic | Real Arabic strings, long/mixed strings, bidi values, fallback fonts, punctuation and diacritics | Font stack audited; rendered test pending |
| Reduced motion | OS preference enabled across app and isolated player | Base rule present; full behavior pending |
| Screen readers | Names, roles, values, expanded/selected states, error association, loading announcements | Pending runtime test |
| Android system bars/safe areas | No duplicated insets; verify status/navigation/cutout with actual configured Android build | Outside code scope; device verification pending |

## 10. Review notes and relationship to #242

- The proposed 32px desktop and 48px touch CSS hit areas stay within the intent and range of #242's project targets. They are explicitly WebView proposals, not platform-unit conversions.
- The semantic colors preserve #242's near-monochrome product direction and introduce only semantic status colors. No Apple blue accent or Liquid Glass dependency is proposed.
- The measured strong-border and focus recommendations address weaknesses in the current CSS baseline. They do not change screen composition or navigation.
- The player-specific compatibility mapping in foundation.css is an intentional boundary and remains outside the application palette migration.
- The current 34px catalogue/episode actions and hover-dependent secondary actions are recorded as implementation risks for later work, not fixed here.
- Approval is required before this specification is treated as the implementation contract. Product-level disagreements should be resolved in #242, not silently changed by a later CSS PR.

## 11. References

### Product and repository authority

- [#242 — Plan an adaptive macOS-inspired redesign across desktop and mobile](https://github.com/PanDuroDev/Anime3rb/issues/242)
- [#243 — Define adaptive desktop, tablet, and phone layouts](https://github.com/PanDuroDev/Anime3rb/issues/243)
- [#244 — Specify visual foundations, control sizing, and accessibility](https://github.com/PanDuroDev/Anime3rb/issues/244)

### Accessibility and platform guidance

- [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)
- [WCAG 2.2 — Contrast Minimum (1.4.3, AA)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- [WCAG 2.2 — Non-text Contrast (1.4.11, AA)](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
- [WCAG 2.2 — Resize Text (1.4.4, AA)](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)
- [WCAG 2.2 — Focus Visible (2.4.7, AA)](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible)
- [WCAG 2.2 — Target Size Minimum (2.5.8, AA)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum)
- [WCAG 2.2 — Target Size Enhanced (2.5.5, AAA)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced)
- [Apple HIG — Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility/)
- [Apple HIG — Typography](https://developer.apple.com/design/human-interface-guidelines/typography)
- [Android Accessibility — Touch target size](https://support.google.com/accessibility/android/answer/7101858)
- [MDN — Using media queries for accessibility](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Using_for_accessibility)
