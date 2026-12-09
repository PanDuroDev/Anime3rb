# Adaptive layout and navigation specification

> **Status:** Planning proposal for review. These are product-layout decisions to validate during implementation, not verified device results or an approval to implement.
>
> **Parent authority:** [#242 — Plan an adaptive macOS-inspired redesign across desktop and mobile](https://github.com/PanDuroDev/Anime3rb/issues/242)
>
> **Owner:** [#243 — Define adaptive desktop, tablet, and phone layouts](https://github.com/PanDuroDev/Anime3rb/issues/243)
>
> **Related planning work:** [#244 — Visual foundations, control sizing, and accessibility](https://github.com/PanDuroDev/Anime3rb/issues/244) · [#245 — Screen hierarchy and implementation boundaries](https://github.com/PanDuroDev/Anime3rb/issues/245)

## 1. Scope and audit baseline

This document defines how the existing Anime3rb destinations and content adapt to available window width, height, and input capabilities. It does not add routes, change URL formats, replace navigation-history behavior, or redesign screen functionality.

The audit baseline is main at ee2003270debc041e48a457a3fd2dff937f3e7f4 (release 0.6.4), matching #242. Relevant implementation observations:

- **src/App.tsx** owns the current app shell, contextual global search, account menu, compact navigation drawer, route rendering, and browser-history integration.
- **src/styles/foundation.css** gives the app a maximum width of 1560 CSS px and 24px horizontal padding. **src/styles/responsive.css** reduces that padding to 14px at widths up to 760px.
- The current navigation drawer exposes seven existing destinations: Home, Browse, History, Favorites, Watchlist, Schedule, and Settings. Account/profile actions are separate in the account menu.
- Global search is currently rendered only for Home, Search, and Browse.
- **src-tauri/tauri.conf.json** disables native window decorations and sets a desktop minimum window size of 360×560. **src/components/WindowControls.tsx** and **src/styles/window-controls.css** provide the custom window controls.
- The current window-control presentation changes around 901 CSS px: the fixed window-corner chrome is shown from 901px upward, while the inline control placement is used below that width. Treat 900/901px as an existing seam to test, not as the proposed navigation breakpoint.
- **src-tauri/android/MainActivity.kt** applies status-bar and display-cutout handling to the native content view on Android 15+ and removes those handled insets before forwarding them to the WebView. Navigation-bar insets are intentionally left available to the WebView/player. Earlier Android versions retain the current decor-fitting behavior.
- **scripts/prepare-android.mjs** copies the maintained MainActivity.kt into the generated Android project. Any later native work must preserve that source-of-truth relationship.

The screen inventory includes Home, Search, Browse, Anime details, Watch, Favorites, Watchlist, History, Schedule, Settings, and Account/Profile flows. Search is a contextual tool and Account/Profile is reached through the account menu; neither needs to become a new navigation destination.

### Explicit ownership boundaries

- **#243 owns:** app-shell composition, responsive layout thresholds, sidebar/navigation presentation, contextual search placement, toolbar composition, window/input behavior, and safe-area layout responsibilities.
- **#244 owns:** semantic visual tokens, colors, typography, borders/radii, shared spacing/control dimensions, platform control-size mapping, and measured contrast/accessibility tables. This document intentionally does not prescribe those values.
- **#245 owns:** screen-by-screen surface hierarchy, nested-surface decisions, and future implementation file ownership. This document describes only the layout space and navigation transitions needed by that audit.
- Exact surface styling, hit-area dimensions, and component appearance must be taken from the reviewed #244/#245 outputs rather than redefined here.

## 2. Responsive model and proposed thresholds

### 2.1 Measurement rules

Use the **available app-shell/container width in CSS pixels**, not the physical display resolution, user-agent, product name, or an assumed device class. The relevant width is the width available to the app after its containing window and already-applied native insets have been accounted for. A resizable desktop window, a tablet in split view, and a phone in landscape can therefore enter the same layout state when they provide the same usable width.

Use width to choose the structural layout. Use input capabilities such as (hover: hover), (pointer: fine), (hover: none), and (pointer: coarse) to adjust interaction affordances. Do not make width decisions solely from pointer type: hybrid devices can expose both touch and mouse/trackpad input.

The thresholds below are proposed starting points. They must be tested on both sides of every transition and adjusted only when measured content no longer fits. They are CSS layout thresholds, not platform-specific point/dp conversions.

### 2.2 App-shell transitions

| Available app-shell width | Proposed shell | Reason for transition |
|---|---|---|
| **≥1120 CSS px** | Full persistent sidebar, focused top toolbar, main content | The #242 desktop sidebar target is 224–240px. Reserving roughly 232px for it, a 24px separation, at least 760px for useful content, and outer content gutters requires about 1040px. The additional space up to 1120px prevents the toolbar and catalogue from being forced into a just-barely-fits state. |
| **832–1119 CSS px** | Persistent compact navigation rail; expand navigation as an overlay rather than consuming more content width | A compact rail needs approximately 64px plus a 16px separation. With a 720px content target and 32px of combined outer gutters, the transition is approximately 832px. This preserves a persistent orientation cue while keeping the page usable. |
| **721–831 CSS px** | No persistent sidebar/rail; navigation opens as a leading-side overlay drawer | A 64px rail would reduce the main region below the preferred 720px content target. Removing the persistent rail gives the page the full available width; the drawer remains discoverable from the toolbar. |
| **≤720 CSS px** | Phone-first shell with compact top bar and persistent bottom navigation | The content can use the full width, while primary navigation moves to the bottom where it remains reachable without opening a drawer. The width is selected from the app's content and toolbar fit, not from a phone/device label. |

The 64px rail is a structural planning estimate, not a specification for icon size or hit areas. Its final geometry must be reconciled with #244. The expanded sidebar width follows the 224–240px planning range already stated in #242.

### 2.3 Screen-content thresholds

Shell navigation and content layout are separate decisions. In particular, changing the sidebar state must not force a watch-page split view.

| Available content-region width | Proposed content behavior | Rationale |
|---|---|---|
| **≥880 CSS px** | Watch page may use a player/episode-list split when the player retains at least 600px and the episode list retains at least 260px, with a real separation between them. | The two regions need about 880px together. If either column would be squeezed below its minimum, stack the list below the player instead. |
| **640–879 CSS px** | Keep Anime details side-by-side when the artwork and text region both remain readable; stack the Watch page. Browse filters may wrap into a second row. | Anime details need an artwork column plus a text column; the Watch page has a larger minimum for its player and episode list. |
| **<640 CSS px** | Stack Anime artwork and details; use a single-column episode list; stack or wrap filter controls. | Prevent narrow metadata columns, cramped episode tiles, and horizontal overflow. |

Catalogue poster grids should use content-driven columns with a **148–160 CSS px minimum poster-card width** as a layout target, rather than fixed device-specific column counts. At a 360px viewport, the current 14px side gutters leave about 332px; two columns at a 148px minimum plus a 12px gap fit without shrinking posters into unusable slivers. Wider containers naturally gain columns. The final spacing and control sizing remain subject to #244.

For episode content, preserve the existing 16:9 artwork relationship. Use a grid only while each tile retains a useful minimum width; below that point use one column/connected rows instead of creating narrow multi-column cards. The exact surface treatment belongs to #245.

## 3. Required viewport map

The values below refer to the app/WebView viewport in CSS pixels. Content widths are approximate planning estimates before any screen-specific inner padding; actual values must be measured in the running app.

| Viewport | Shell and navigation | Toolbar and search | Content layout and states |
|---|---|---|---|
| **1280×820 — wide desktop** | Full persistent sidebar. Group existing destinations into Discover (Home, Browse, Schedule), Library (History, Favorites, Watchlist), and Preferences (Settings). Sidebar can be collapsed by an explicit control. | One focused top toolbar: navigation/sidebar control and current view context at the leading side; contextual search when the current destination supports it; account menu and low-frequency actions at the trailing side. Window controls stay anchored to the app window and outside draggable space. | Main region is approximately 950–1000px after sidebar and gutters. Poster grid can naturally reach about five or six columns at the proposed card minimum. Anime details stay side-by-side. Watch may use the player/episode-list split if both minimum columns fit. Loading placeholders follow the same grid/rail geometry; empty/error states occupy the content region and keep their explanation and recovery action visible. |
| **1024×768 — compact desktop** | Compact persistent rail. Expanding the full navigation opens an overlay; it must not permanently squeeze the content region. All navigation groups remain available. | Keep view title, navigation control, account access, and contextual search. Move secondary page actions to a More/overflow menu rather than compressing labels or hiding the account entry. On Home/Search/Browse, search may move below the leading toolbar row if the center region no longer fits. | A usable main region remains after the rail. Catalogue columns are content-driven (typically four or five at the proposed minimum). Anime details remain side-by-side if their inner content width is ≥640px. Watch uses the split only if the actual content region is ≥880px; otherwise stack. |
| **900×700 — intermediate resizable window** | Compact rail at the proposed 832px threshold. Expanded navigation is an overlay. The app must not oscillate between modes while the user resizes around a threshold. | Keep the compact toolbar; secondary actions move to overflow. Contextual search remains easy to reach and may occupy its own row. Explicitly test the existing 900/901px window-control presentation seam to ensure controls are neither duplicated nor missing. | The available content region is expected to be below the Watch split threshold, so the episode list follows the player. Poster grid remains multi-column only while each poster meets its minimum width. Dialog bodies scroll within the window rather than being clipped by the 700px height. |
| **768×1024 — tablet portrait** | Overlay drawer; do not reserve a permanent sidebar or rail. The menu is opened by an always-visible toolbar control and can be dismissed without relying on a swipe. If a wider tablet window is resized past 832px, it can adopt the compact rail. | Compact toolbar with contextual search on Home/Search/Browse. Search may occupy a separate full-width row. Browse filters remain in the Browse content area and wrap or disclose when necessary. | Full content width can support a few poster columns and side-by-side Anime details if their inner width remains ≥640px. Watch remains stacked unless its content region independently reaches 880px. Dialogs are bounded by the available height and scroll internally. |
| **430×932 — large phone portrait** | Phone shell with a persistent bottom navigation bar. The navigation drawer remains available for secondary destinations. Account/profile actions stay in the account menu. | Compact top bar. On Home/Search/Browse, search is visible in a dedicated row or expands into a full-width field; it is not shown on Anime, Watch, Settings, or Account screens. Less frequent page actions move to their page menu/overflow. | Two poster columns at the proposed card minimum. Anime details stack if the content width is below 640px. Episode lists use one column. Watch player is full content width, with the episode list after it. Empty/loading/error states use the same content flow and do not cover the bottom navigation. |
| **390×844 — common phone** | Same phone shell and bottom navigation; active destination must remain identified by label/state, not color alone. | Same contextual-search rule. When the keyboard opens, the search field and current result context must remain reachable; the bottom navigation must not cover the focused field or submit action. | Two poster columns remain viable. Use one-column episode rows and wrapped metadata rather than a narrow split layout. Dialogs and menus stay within the visual viewport and avoid covering their focused control. |
| **360×800 — narrow phone** | Same phone shell. This is the narrowest width allowed by the current desktop Tauri minimum width, and is also an important Android/WebView test width. | Keep the top bar to its essential navigation, page context, account access, and contextual search. Avoid placing several text actions side-by-side. Search opens or occupies a separate row only on Home/Search/Browse. | With 14px side gutters, about 332px remains for content; two 148px poster columns plus a 12px gap fit. If actual measured gutters/card minimums differ, drop to one column rather than overflow horizontally. Dialog content and long Arabic/mixed-script text must wrap and scroll. |
| **Phone landscape / short height** | Treat a touch/coarse-pointer viewport with height **≤480 CSS px** as short-height even when its width is ≥832px. Override the persistent rail with a compact toolbar navigation control and overlay drawer. Do not misclassify a wide, short phone window as a desktop sidebar layout. | Keep the toolbar compact. Avoid stacking a second persistent navigation row above the player. In the normal page the bottom navigation can remain available; while the Watch route enters its immersive/fullscreen player state, hide app-level navigation chrome to preserve viewing space and retain an explicit route/back path. | Player receives the available width and a height bounded by the remaining visual viewport; the episode list becomes a scrollable region below the player or an accessible secondary panel. Dialogs use a bounded, internally scrollable body; actions remain reachable above the on-screen keyboard/system bars. No essential action depends on hover. |

### 3.1 Intermediate-width verification points

Test both sides of the proposed transitions, not only the eight named reference viewports:

| Transition | Test above | Test below | Expected result |
|---|---:|---:|---|
| Full sidebar at 1120px | 1136px | 1104px | Full sidebar above; compact rail below. |
| Compact rail at 832px | 848px | 816px | Compact rail above; overlay drawer below. |
| Phone shell at 720px | 736px | 704px | Tablet overlay shell above; phone bottom navigation below. |
| Watch split at 880px content width | 896px | 864px | Split only when both minimum columns fit; stacked below. |
| Anime-details split at 640px content width | 656px | 624px | Side-by-side above; stacked below. |
| Existing window-control seam at 901px viewport | 912px | 900px | Verify exactly one correct set of window controls at either width. |

These are validation points, not extra product/device categories. When app padding, scrollbars, safe-area values, or an embedded parent reduce the actual content region, use the measured content-region width rather than assuming the viewport width equals the available width.

## 4. Navigation model

### 4.1 Desktop

Use a persistent, collapsible sidebar while the full-sidebar threshold is met. Group only existing destinations:

- **Discover:** Home, Browse, Schedule.
- **Library:** History, Favorites, Watchlist.
- **Preferences:** Settings.

The current account menu remains separate and contains the existing profile/account actions: Switch profile, Add account, Account settings, Sign in/Sign out. Search is not a sidebar destination; it remains contextual to Home/Search/Browse. Anime and Watch are content/detail routes entered from existing catalogue/content actions or deep links, not new primary navigation entries.

The toolbar should orient the user to the current view, expose sidebar/back navigation when relevant, show contextual search when allowed, and retain account access. Keep the toolbar focused. Page-specific filters and actions stay with their page; infrequent toolbar actions move to overflow at narrower widths.

When the sidebar is collapsed, its navigation entries must remain discoverable through persistent accessible names and a deliberate expand control. Do not make labels available only through hover tooltips.

### 4.2 Tablet

Use available width rather than a tablet label:

- At 832px and above, show the compact rail by default; expanding it overlays content.
- From 721px through 831px, use an overlay drawer with no permanent rail.
- The drawer is opened by an explicit button, closes via a visible close control, outside activation, or Escape, and restores focus to its opener.
- Touch, stylus, mouse/trackpad, and keyboard users receive equivalent ways to open, navigate, and close it. Edge-swipe may be an enhancement, never the only method.
- Content grids and split views still use their own minimum content widths; the presence of a tablet-sized window does not imply that the Watch split is viable.

### 4.3 Phone

Prefer a compact bottom navigation arrangement over the current hamburger-only primary navigation. The proposed persistent entries are:

1. Home
2. Browse
3. Schedule
4. Library group

**Library is a navigation group control, not a new page or route.** Activating it opens a compact sheet/menu containing the three existing Library destinations: History, Favorites, and Watchlist. Selecting one navigates directly to that existing destination. No /library route, synthetic history entry, hidden tab, or new product capability is introduced.

This model keeps the three discovery/schedule destinations directly visible while keeping the related personal collections together. Settings and Account/Profile remain available through the existing account/preferences entry points. Search remains contextual in the top bar for Home/Search/Browse, not a permanent bottom tab.

The grouping is a product-architecture proposal, not a claim based on usage analytics: no navigation-usage telemetry was established in this audit. Review the grouping with the product owner before approval. If later usage evidence shows that one Library destination needs direct placement, revise the primary ordering in this planning issue rather than adding routes or hiding important destinations behind an arbitrary More tab.

### 4.4 Alternatives considered

| Alternative | Decision | Reason |
|---|---|---|
| Keep the hamburger drawer as the only phone navigation | Not recommended as the primary phone model | It preserves the current compact pattern but requires opening a menu for every primary destination and provides weaker at-a-glance orientation. Keep the drawer for secondary navigation. |
| Put all seven current menu destinations into a bottom tab bar | Rejected | It crowds the compact navigation area and treats all destinations as equally primary. Apple HIG guidance recommends using only the tabs needed for frequent top-level navigation and avoiding overflow tabs. |
| Add a new Library page/route to simplify the bar | Rejected | It changes the route inventory and navigation history, outside #243 scope. The Library item is only a grouping control that opens existing destinations. |
| Show a persistent desktop sidebar at every width | Rejected | It consumes too much width in compact windows and tablet portrait; use the rail/drawer states instead. |

### 4.5 Navigation-state preservation

Responsive changes are presentation-only:

- Keep the existing go, push, replace, browser history, Android Back, and direct deep-link behavior.
- Selecting a destination from the sidebar, bottom navigation, or Library sheet must call the same existing destination navigation path as the current menu.
- Do not reset a route, search query, selected filter, current episode, or page state merely because the window crossed a breakpoint.
- Do not create new URL patterns or alter route serialization.
- Preserve the existing back-to-parent behavior for Anime/Watch detail routes, including direct deep links that have no previous in-app entry.
- Maintain aria-current/selected-state semantics for the active existing destination.

## 5. Toolbar and contextual search

### 5.1 Toolbar composition

| Width/state | Leading region | Center/content region | Trailing region |
|---|---|---|---|
| Wide desktop | Sidebar toggle when applicable and current view title/context | Contextual search on Home/Search/Browse; otherwise leave the region focused and uncluttered | Account menu, essential current-page actions, then overflow for lower-frequency actions |
| Compact desktop/tablet | Menu/sidebar control and current view context | Search may move to a second row when it cannot fit without compressing the title or actions | Account menu remains visible; secondary actions move to overflow |
| Phone portrait | Brand/page context and explicit navigation control | Search row only on Home/Search/Browse; otherwise do not reserve a blank search region | Account access and only the current page's essential actions |
| Phone landscape, short height | Compact back/menu control and short page context | Avoid persistent second-row content | Account/page actions remain reachable without covering the player |

Do not choose icon dimensions, button hit-area values, colors, radii, or typography here; those are owned by #244. The toolbar must not solve width pressure by shrinking controls below the reviewed #244 accessibility targets.

### 5.2 Search behavior

The current conditional rule is the correct product boundary: global search belongs on **Home, Search, and Browse** only.

- On wide layouts, place the search field in the toolbar when the title and trailing actions still fit.
- At compact widths, move it to a dedicated row or an explicit expandable region without displacing the main navigation/account controls.
- On the Search route, keep the active query visible and editable.
- On Home and Browse, opening search must preserve the current route/query semantics already implemented by the application.
- Do not show the global search field on Anime details, Watch, Favorites, Watchlist, History, Schedule, Settings, or Account/Profile.
- Browse filters and sort controls remain in Browse content and may wrap or use a disclosure on narrow widths. They are not global toolbar items.

## 6. Content layout, states, and dialogs

### 6.1 Content behavior

- **Home:** retain the current content rails and Continue Watching flow. Catalogue density changes with available width; do not force a fixed number of columns.
- **Search/Browse:** use the same responsive poster-grid rules. Browse filters wrap or become a compact disclosure as the content width decreases. Keep the search control reachable without duplicating it on unrelated screens.
- **Anime details:** keep artwork and descriptive content side-by-side only while both columns meet their minimum widths; stack them below 640px of content width. Episode artwork keeps its existing aspect ratio.
- **Episode selection:** use a multi-column grid only while each episode item remains readable; below the minimum tile width, switch to one column/connected rows. Keep watched/filler/status text in the content flow rather than truncating the action.
- **Favorites/Watchlist/History/Schedule:** reuse the catalogue/list content region and responsive card rules. Empty states remain inside the current screen's content flow and provide the existing route/action that helps the user continue.
- **Settings/Account/Profile:** keep forms in a single readable column when width is constrained. On wider windows, a secondary column is allowed only if the form fields retain their readable width; no route or account behavior changes.
- **Watch:** use the split only when the content-region minimums in §2.3 fit. Otherwise, stack player first and episode list second. In short-height landscape, prioritize the player and expose the episode list as a reachable secondary panel/list.

### 6.2 Loading, empty, and error states

Responsive behavior should not create separate state logic:

- Loading placeholders follow the geometry of the content they replace; they must not force a wider grid than the loaded content can use.
- Empty and error states remain within the page's main content region and retain their message and recovery action.
- A state message must not be clipped by a persistent sidebar, bottom navigation, player controls, or a short viewport.
- If an error appears inside a dialog or menu, it stays within that interaction's scrollable region and does not move the close/confirm actions offscreen.
- Preserve existing request, retry, provider, account, and playback behavior. Layout-only work must not change how state is fetched or recovered.

### 6.3 Dialogs, popovers, and short viewports

- On desktop, keep dialogs within the app window and center them relative to the visible content region, not behind the sidebar or window controls.
- On tablet, menus/popovers must choose a direction that remains inside the available viewport; a drawer must not be clipped by the window edge.
- On phone portrait, dialogs may become full-width/sheet-like, but must preserve the same action order and dismiss behavior.
- On phone landscape or whenever the visual viewport becomes short, bound the dialog by the current visual viewport and allow the content body to scroll internally. Keep primary and dismiss actions reachable; do not rely on the document scrolling behind a modal.
- Recalculate the available dialog space when the on-screen keyboard opens. The focused field, validation message, and submit/cancel actions must remain reachable.
- Menus and popovers must stay inside safe areas and must not cover the control that opened them in a way that prevents users from understanding or dismissing them.

## 7. Input, window, and motion behavior

### 7.1 Pointer, touch, keyboard, and hybrid input

| Input capability | Required behavior |
|---|---|
| Mouse/trackpad or fine pointer | Hover may reveal supplemental information or previews. It must not be the only way to reveal or activate an essential action. Keyboard focus must expose the same essential action. |
| Touch/coarse pointer | Essential card, episode, menu, and toolbar actions are visible or directly reachable without hover. Touch navigation uses explicit buttons and scrollable lists; gestures are optional enhancements. Exact targets and spacing are owned by #244 and must follow the platform references there. |
| Keyboard | All navigation and toolbar controls are in a logical Tab order. Focus is visible and not obscured by fixed navigation. Menus/dialogs support expected Escape/dismissal and focus return. Opening navigation moves focus into it; closing it restores focus to the opener unless navigation has intentionally moved focus to the destination. |
| Hybrid touch + pointer | Keep the layout selected by width, not the last-used input or user-agent. Support both click/keyboard and touch. A device with hover capability must not make an action unavailable to its touch input. |
| Screen reader/assistive input | Expose meaningful names, roles, selected/current states, and the same destination hierarchy as the visible navigation. Do not make icon-only navigation ambiguous. |

Apple's platform control-size references use points, Android touch targets use dp, and WCAG success criteria use CSS pixels. They are not interchangeable. #244 owns the measured project targets and their platform-specific mapping; this document only requires that the same navigation remains operable under all input methods.

### 7.2 Window resizing and window chrome

- Resize continuously across the proposed transitions. The sidebar may collapse or become an overlay, but the current route, navigation history, query, and page state remain intact.
- Do not force the main content to preserve a desktop split view when its measured content width falls below the split minimum.
- Desktop window controls remain associated with the native Tauri window, not with the page's content grid. They must not be duplicated when the current 901px presentation seam is exercised.
- The current desktop Tauri window is undecorated and has a 360×560 minimum. Do not assume a desktop window can reach a height below that configured minimum; the short-height landscape case is primarily a mobile/WebView scenario unless the native window constraint changes in a separate approved issue.
- Keep the drag region limited to deliberately non-interactive titlebar space. Tauri documents that data-tauri-drag-region applies to the element it is placed on; do not add it to buttons, search fields, account controls, window controls, or navigation items. The current header/topbar-start markers must be preserved and checked for accidental drag/click overlap.
- Do not introduce custom double-click, drag, resize, or maximize behavior as part of this planning issue. Verify existing window behavior and record any functional defect separately.

### 7.3 Android system bars and safe areas

The current native activity is already responsible for part of the Android safe-area contract:

1. On Android 15+ (the code path guarded by VANILLA_ICE_CREAM), the native content view applies status-bar and display-cutout padding.
2. Those status-bar/display-cutout insets are then set to Insets.NONE before forwarding them to the WebView. CSS must not add the same top/side inset again.
3. Navigation-bar insets are intentionally not consumed by that native code path so the WebView/player can keep controls clear of the bottom system area.
4. On earlier Android versions, the activity currently relies on normal decor fitting because enableEdgeToEdge() is not enabled.

For a future bottom navigation bar, apply the bottom safe area once at the WebView layout boundary that owns the bar. Confirm the actual values delivered to the WebView before adding or changing env(safe-area-inset-*) padding. The existing navigation drawer already adds CSS safe-area padding; do not blindly add another native or CSS offset.

Validate both Android gesture navigation and three-button navigation, display cutouts, keyboard-open state, and player fullscreen. The player fullscreen behavior and its existing system-bar policy must remain unchanged. Any required native work must update the maintained src-tauri/android/MainActivity.kt and use the existing preparation flow; generated Android output is not an independent source of truth.

### 7.4 Motion

- Respect prefers-reduced-motion. Sidebar collapse, drawer presentation, bottom navigation selection, and dialog transitions must have a non-animated or materially reduced alternative.
- Do not use large sliding motion that delays access to navigation or shifts the user's focus context.
- Avoid layout transitions that cause content to jump while the user is typing, scrolling, or watching.
- Motion is supplemental; all navigation and dismissal actions remain available without animation.

## 8. Decision record

| Decision | Rationale and evidence | Alternative considered | Condition | Status / risk |
|---|---|---|---|---|
| Use width-first shell states at 1120 / 832 / 720px | #242 requires window/container-driven adaptation and gives a 224–240px desktop sidebar target. Apple's layout guidance says to respond to available size rather than device type/orientation. | Device-name breakpoints or one shared shell | Actual app-shell/container width | **Proposed; requires prototype validation on both sides of every threshold.** |
| Use full sidebar → compact rail → overlay drawer | Keeps top-level navigation discoverable while protecting main content width. Apple HIG describes sidebars as space-intensive and supports more compact navigation when space is limited. | Persistent full sidebar or hamburger-only at every width | 1120px and 832px shell thresholds | **Proposed; rail geometry must be reconciled with #244.** |
| Use phone bottom navigation with a Library group control | Keeps Home/Browse/Schedule visible; clusters the existing History/Favorites/Watchlist destinations without adding a route. Apple HIG describes tab bars as navigation between top-level sections and cautions against overflow tabs. | Seven direct tabs, or a hamburger-only phone | ≤720px; short-height landscape has its own override | **Product decision pending review.** No usage telemetry was established, so the grouping/frequency assumption must be reviewed. |
| Keep Search contextual | Matches the current App.tsx rule: Home/Search/Browse only. Prevents irrelevant header chrome on detail, watch, settings, and account screens. | Global search on every screen or a permanent search tab | Current route kind and available toolbar width | **Proposed; preserves current functional behavior.** |
| Split Watch only at 880px content width | A 600px player plus 260px episode list and separation need about 880px. | Always split, or stack at every width | Measured Watch content region | **Proposed; validate with real player/sidebar content and text scaling.** |
| Stack Anime details below 640px content width | Prevents artwork and metadata from squeezing into unreadable columns. | Keep two columns at every width | Measured Anime content region | **Proposed; validate using long Arabic and mixed-script text.** |
| Keep route/history behavior invariant across layout changes | Current app routing and browser-history state are functional behavior outside #243 scope. | Distinct route paths or new navigation state per layout | Every breakpoint transition | **Scope constraint; no route or navigation-history changes permitted.** |
| Keep Android inset ownership explicit | Current MainActivity.kt consumes top/cutout insets natively on Android 15+ but leaves navigation insets available to the WebView. | Apply the same CSS padding to all edges on all OS versions | Android API level, system navigation mode, fullscreen state | **Preservation requirement; device verification pending.** |
| Keep drag regions separate from controls | Tauri's documented drag-region behavior is element-scoped; controls must remain clickable and keyboard-operable. | Mark the entire toolbar/control region draggable | Desktop Tauri window | **Preservation requirement; test current DOM boundaries during implementation.** |

## 9. Verification matrix for later implementation

These checks are planning acceptance guidance, not evidence that the running app has already passed them.

### Width, height, and content

- [ ] Test all required viewports: 1280×820, 1024×768, 900×700, 768×1024, 430×932, 390×844, 360×800, and phone landscape.
- [ ] Test both sides of all shell and content thresholds in §3.1.
- [ ] Verify that poster cards never drop below their content minimum or overflow the app container.
- [ ] Verify Anime details at 656px and 624px of content width.
- [ ] Verify Watch split/stack at 896px and 864px of content width, including player and episode-list loading/empty/error states.
- [ ] Resize a desktop window through each shell transition without losing route, query, filters, current episode, or navigation history.
- [ ] Confirm the 900/901px window-control transition shows exactly one operable set of window controls.
- [ ] Test Arabic, English, long translated labels, and mixed Arabic/Latin metadata without clipping or horizontal page scrolling.

### Navigation and input

- [ ] All seven existing destinations remain reachable with the proposed desktop/tablet/phone navigation grouping.
- [ ] Library group selection navigates to existing History/Favorites/Watchlist destinations without introducing a Library route.
- [ ] Account/profile actions remain reachable through the existing account flow.
- [ ] Search is present only on Home/Search/Browse and remains usable at narrow widths.
- [ ] Mouse/trackpad, touch-only, keyboard-only, and hybrid input all expose the same essential actions.
- [ ] No essential card or navigation action appears only on hover.
- [ ] Focus is visible, follows a logical order, and is not obscured by a fixed sidebar, bottom bar, drawer, or dialog.
- [ ] Drawer, Library sheet, menus, and dialogs close with their visible controls and expected keyboard dismissal; focus returns appropriately.
- [ ] Reduced-motion mode avoids large layout movement and preserves all actions.

### Window and Android

- [ ] Tauri drag-region space does not overlap clickable controls; window controls remain operable.
- [ ] Android 15+ status-bar/display-cutout padding is not duplicated in CSS.
- [ ] Android gesture-navigation and three-button-navigation modes keep the bottom navigation and player controls clear of system UI.
- [ ] Older Android decor-fitting behavior remains correct.
- [ ] Phone landscape dialogs and menus remain usable with the on-screen keyboard visible.
- [ ] Player fullscreen and its existing system-bar/orientation behavior remain unchanged.

## 10. Official platform and accessibility references

These references inform platform behavior. #242 remains the Anime3rb product authority; official guidance takes precedence for platform facts and accessibility constraints.

- Apple Human Interface Guidelines — [Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars/): a sidebar is useful for navigation between areas/collections but uses substantial space; consider a more compact navigation presentation when space is limited.
- Apple Human Interface Guidelines — [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars/): tab bars navigate among top-level sections; preserve navigation state, use the necessary tabs, avoid overflow tabs, and keep labels clear.
- Apple Human Interface Guidelines — [Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars/): group controls by role and frequency; define which items move to overflow as available width changes.
- Apple Human Interface Guidelines — [Layout](https://developer.apple.com/design/human-interface-guidelines/layout/): adapt to available size and orientation, not device labels; preserve functionality while changing its presentation.
- Apple Human Interface Guidelines — [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility/): support different capabilities/input methods, larger text, and platform-appropriate control sizing. Detailed size mapping belongs to #244.
- Android Accessibility Help — [Touch target size](https://support.google.com/accessibility/android/answer/7101858): recommends at least 48×48dp touch targets and spacing between nearby targets. The project mapping is owned by #244.
- Android Developers — [Display content edge-to-edge in views](https://developer.android.com/develop/ui/views/layout/edge-to-edge): explains system-bar/display-cutout insets and handling visual overlap in edge-to-edge layouts.
- W3C — [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/): relevant criteria include 1.4.4 Resize Text, 1.4.10 Reflow, 2.4.11 Focus Not Obscured (Minimum), and 2.5.8 Target Size (Minimum). #244 owns the project's measured conformance/control-size specification.
- Tauri v2 — [Window Customization](https://v2.tauri.app/learn/window-customization/): documents undecorated windows, titlebar setup, and the element-scoped data-tauri-drag-region behavior.

## 11. Completion and approval status

This artifact covers the layout map, proposed width transitions, navigation hierarchy, contextual search, toolbar behavior, input/window interactions, safe-area ownership, decision record, and later verification matrix requested by #243.

- Documentation scope: **complete for review**.
- Runtime/device verification: **not performed by this planning PR**; listed as later implementation validation.
- Product approval: **pending review**. Do not treat the proposed thresholds or phone Library grouping as approved until reviewed under #243 and reconciled with #242.
- No application source, CSS, Rust, Kotlin, routing, tests, or native configuration changes are included in this work.
