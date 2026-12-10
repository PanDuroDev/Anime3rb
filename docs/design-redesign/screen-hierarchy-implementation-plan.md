# Screen Hierarchy and Implementation Ownership Plan

**Status:** Planning proposal submitted for review; not approval to implement  
**Issue:** [#245 — Audit screen hierarchy and define implementation boundaries](https://github.com/PanDuroDev/Anime3rb/issues/245)  
**Parent product brief:** [#242 — Plan an adaptive macOS-inspired redesign](https://github.com/PanDuroDev/Anime3rb/issues/242)  
**Adaptive layout prerequisite:** [#243](https://github.com/PanDuroDev/Anime3rb/issues/243), delivered by [PR #247](https://github.com/PanDuroDev/Anime3rb/pull/247)  
**Visual/accessibility prerequisite:** [#244](https://github.com/PanDuroDev/Anime3rb/issues/244), delivered by [PR #246](https://github.com/PanDuroDev/Anime3rb/pull/246)  
**Audit baseline:** release 0.6.4, main at ee2003270debc041e48a457a3fd2dff937f3e7f4  
**Planning branch baseline:** main at 222744e7df819a2ca0e866f9a81499610a2fde51  
**Prepared:** 2026-12-10

> This document defines visual composition and future ownership boundaries only. It does not change application code, styling, routes, providers, accounts, playback behavior, tests, or native configuration. All recommendations remain subject to review and explicit consolidation/approval in #242.

## 1. Prerequisite review and authority

### 1.1 Prerequisites

| Prerequisite | Delivery | Read-through in preparation for #245 | Remaining approval |
|---|---|---|---|
| #243 — adaptive layout and navigation | PR #247 merged into main on 2026-12-10 | Reviewed the merged responsive map, content-width transitions, navigation proposal, input behavior, safe-area notes, and verification matrix | The document marks the proposed transitions and phone Library grouping as pending product review. |
| #244 — visual foundations and accessibility | PR #246 merged into main on 2026-12-10 | Reviewed the merged semantic-token proposal, contrast calculations, hit-area matrix, CSS ownership rules, and player-isolation boundary | The document marks the visual system as a proposal; rendered/device verification remains pending. |

Both prerequisites were merged before this audit was finalized. Their merged files are present on main. A comparison against the #242 audit baseline shows that the only changes since that baseline are the two planning documents; no application source or styling files changed.

**Review qualification:** the two prerequisite PRs have no formal GitHub review submissions or inline review threads recorded. Their issue/PR discussion describes the documents as proposals awaiting review. The read-through above is the prerequisite review performed for this planning artifact; it is not represented as approval by other reviewers or as final product approval. The thresholds, token values, and other proposal decisions remain provisional until #242 confirms them.

### 1.2 Authority and non-duplication

Apply this order when a future implementation decision is made:

1. Official platform/accessibility guidance governs platform facts and conformance requirements.
2. #242 governs Anime3rb product scope, supported targets, existing behavior, and design direction.
3. #243 governs responsive shell/navigation decisions and their proposed content transitions.
4. #244 governs semantic visual tokens, contrast, control/hit-area targets, accessibility mapping, and shared CSS principles.
5. This document governs screen composition, surface hierarchy, and exclusive implementation ownership.

This document deliberately does **not** restate color values, typography scales, spacing values, corner radii, control dimensions, platform unit conversions, contrast ratios, or responsive breakpoint values. Refer to #244 and #243 respectively.

The responsive proposal's provisional Library grouping must continue to navigate only to existing History, Favorites, and Watchlist destinations. It must not create a Library route or alter route/history/deep-link semantics. Any disagreement with a prerequisite is a parent-issue decision, not a local implementation adjustment.

## 2. Audit method and composition rules

The audit uses the current main-branch component structure and the source inventory established by #242. It distinguishes four kinds of UI:

- **Independent entity surface:** one selectable/actionable item, such as an anime poster, profile tile, or standalone account task. One surface is justified.
- **Group surface:** one parent surface for a coherent set of related rows or controls. Its children remain flat unless a child is genuinely an independent task.
- **Connected list:** repeated records presented as one continuous list with separators, not as separate floating cards.
- **Transparent layout wrapper:** a structural container used for grid, flex, alignment, or responsive composition. It does not receive another visible card treatment.

Apply these rules across all screens:

1. Use spacing, heading hierarchy, alignment, and separators before adding a background, border, radius, or shadow.
2. A card must correspond to a distinct selectable entity or independent task. Do not create cards to frame labels, controls, metadata, status text, or a collection that already has a meaningful parent surface.
3. A poster, thumbnail, title, progress indicator, and status badge that belong to one action remain content within that one action. They are not separate nested cards.
4. Settings, episode, account-choice, history, and release-date records should normally be connected rows inside their group.
5. Empty, loading, error, progress, and confirmation states stay in the content flow they describe. They must not add another card layer inside an existing group.
6. Keep the primary action visually and structurally first. Secondary actions must remain reachable on touch, keyboard, and pointer input; hover is never the only way to reveal an essential action.
7. Preserve all current data, action, selection, navigation, persistence, and recovery semantics. A visual plan does not authorize changing what an action does.
8. A layout wrapper stays visually transparent even when its children are separate cards.

## 3. Screen-by-screen hierarchy audit

The responsive column in this table refers to the composition decisions already documented by #243. The accessibility and control treatment refers to #244. No new breakpoints or token values are introduced here.

| Screen / section | Current structure and surface decision | Content and action order | States and responsive composition |
|---|---|---|---|
| App shell, topbar, navigation | Keep one shell. Keep brand/navigation, contextual search, account menu, and window controls as distinct controls within a transparent toolbar. Keep the navigation drawer as one overlay panel; do not card-wrap its links. | Brand/home and primary navigation first; contextual search only on Home, Search, and Browse; account access and page-specific actions remain available without crowding the toolbar. Secondary navigation may use the approved overflow/grouping model. | Follow #243 for desktop sidebar, compact/tablet, and phone navigation. Preserve Tauri drag-region boundaries, window-control behavior, keyboard focus return, and Android inset ownership. |
| Home | Keep one poster/card per independent title in each rail. Keep each rail as a transparent section with a heading, rail controls, and one horizontal item collection. Continue Watching remains a distinct rail, not a nested page card. | Continue Watching first when present, then remote catalogue rails in source order. Opening an item is the main action; watchlist/favorite/remove controls remain separate secondary actions on the same item. | Loading uses rail-shaped skeletons. Request failure uses one inline error/retry state. Partial data warnings stay inline above available rails. Do not create empty cards for missing rails; if the screen has no usable content, use one page-level empty state. |
| Search | Keep the results region as a transparent page section. Each result remains one Catalogue card; do not add a second results-grid card around the grid. | Results heading and count, then the poster grid. The global search input remains in the contextual shell, where the user can edit the query. A result card opens its title; card-level save actions remain secondary. | Loading uses the same grid geometry as results. Error uses the shared error state and Retry. Empty results use one inline empty state with an explanation; do not place a notice-card inside the results surface. |
| Browse | Keep one compact filter-group surface, if a surface is needed. Filter/select controls are controls, not nested mini-cards. The results heading, sort controls, pagination, and catalogue grid remain separate parts of the page flow. | Filters and Reset first; active-result heading/count next; sort/direction and page navigation alongside the heading; poster grid last. Title opening is primary, save actions secondary. | Filter-option loading/error remains inline in the filter group. Catalogue loading/error/empty follows the Search pattern. On narrow content widths, filters may wrap or disclose as described in #243; do not invent a new layout threshold here. |
| Anime details | Keep the poster and information in one hero composition. Flatten extra metadata into a definition list/grid; remove the current outer-plus-inner double surface. Keep the episode section and related-title section as separate semantic sections, not as one enclosing mega-card. | Poster/title and essential metadata first; description; primary Play episode/Play movie; secondary Watchlist and Favorite actions. Then additional metadata/source attribution; episodes (season, episode search, count, grid, pagination); related anime last. Movies retain their existing movie-specific action and do not show an episode section. | Loading uses AnimeSkeleton geometry; fetch errors use the shared error/retry state. Empty episodes and unavailable related titles remain inline in their respective sections. Metadata reflows using #243's content-width decision and flexible columns; do not force a cramped fixed-column grid. |
| Episode grid on Anime details | Keep one actionable EpisodeCard tile. Thumbnail, progress, episode number, watched/filler tags, title, and watched toggle belong to the same tile. No separate thumbnail/text/status card. | Episode play is the main tile action. Watched/unwatched is a distinct secondary control with its own accessible name and focus target. Keep number/status before the episode title in reading order. | Skeleton tiles match the tile geometry. Empty search results remain inside the episode section. Preserve existing season selection, episode search, pagination, artwork fallback, filler metadata, progress, and watched state. |
| Watch — episodic | Keep the watch toolbar separate from the player/list composition. Preserve one watch-side panel containing connected episode rows; do not float every row as a card. The Player remains its own isolated subsystem, not a child card restyled by application tokens. | Back/title and Previous/Next episode navigation first; player is the primary content; episode search and connected episode list are secondary navigation. The active episode remains identifiable and reachable. | Follow #243 for split versus stacked content. When stacked, player precedes the episode list. Loading uses WatchSkeleton; load errors use the shared error/retry state; no-match episode search uses one inline empty row/state. Keep focus, player controls, and pagination reachable in short viewports. |
| Watch — movie/media-only | Keep the title/back toolbar and one player region. Do not create an empty episode sidebar or a placeholder card for a list that does not apply. | Back to the title/details view, title context, then the player. Preserve the current media-only playback contract. | Loading/error follows Watch. The player fills the available content region; no episode-list loading or empty state is rendered. |
| Favorites | Keep the page header/count and reuse the existing Catalogue card pattern: one card per saved title. The grid wrapper stays transparent. | Heading/count, then the poster grid. Opening the title is primary; Favorite removal behavior remains the existing card action. | Initial hydration status remains a simple loading message/state. Empty Favorites remains one page-level state. Shared card styling is owned by the Catalogue workstream, not redefined here. |
| Watchlist | Keep one independent entry surface per saved title. Within an entry, poster/title, explanatory metadata, and Remove are parts of the same entry; do not add nested poster or action cards. The grid wrapper remains transparent. | Title opening first; supporting saved-state information next; Remove as a clearly separate secondary action. Preserve the current disabled/navigation behavior for entries whose provider-specific navigation is unavailable. | Empty Watchlist keeps its current Browse action. The grid adapts using #243's content-width rules. Touch users must be able to reach Remove without hover. |
| History | Convert/retain records as one connected list, not one floating card per episode. Each row is an actionable episode record; artwork and progress are supporting content inside the row. | Heading/count, then rows ordered by the existing history selector. Opening the episode is the row's main action. Status, timestamp, and progress are secondary information. | The current local read is synchronous and does not need an invented network-loading state. Empty history remains one page-level state. Preserve the distinction between watched, in-progress, and manually-unwatched records. |
| Schedule | Keep one expandable entry surface per Watchlist title. The expanded dates are an inline subsection of that same entry. Release records form one connected ordered list, not nested episode cards. | Page heading/count and explanation; each title disclosure; within an expanded entry, release date then episode number/title; source attribution last. | Preserve per-entry idle, loading, error/retry, unmatched schedule, no upcoming episodes, and success states. These appear inline within the disclosure. The page-level no-Watchlist state retains its Browse action. |
| Settings — Appearance | Keep the theme choices as one mutually exclusive selection group. The profile-picker background setting remains one settings group surface with a connected row; its file input and optional remove action remain controls. | Section heading; theme choice/current appearance; background description and upload/remove action. | Keep settings rows flat. Upload/reset feedback remains inline. On narrow screens, the theme options and row actions reflow without changing the preference semantics. |
| Settings — Providers | Consolidate the provider selector and provider-health presentation into one Providers group surface, with the selector/Refresh controls first and provider health records as connected rows below. Remove the current visual split into two sibling cards if the group reads as one task. | Provider selector and Refresh are the section-level controls. Provider names, health, timestamps, failure counts, circuit state, and last error are row content, not independent cards. | Loading, refresh failure, no registered providers, and per-provider status/error remain inline in the same group. Preserve provider selection and health/capability behavior delivered by #227; do not reimplement, reinterpret, or alter provider logic. |
| Settings — Playback and Content visibility | Preserve one group surface per settings section, with flat connected preference rows and their switches. Do not put each switch/description in its own card. | Section heading/description, then setting name and explanation, then its switch. Keep the setting label and switch in the same row relationship. | Preserve current preference values and behavior. Responsive row stacking must keep each switch associated with its label and description. |
| Settings — Account and Updates | Keep each section as one group surface with a single task row. Do not wrap its action in another card. The UpdateWindow remains one dialog surface. | Account: concise description then Manage account. Updates: version/explanation then Check for updates. Dialog: title/close, current/checking/available/error information, progress where applicable, then phase-appropriate actions. | Update check, download, install, verification-blocked, and failure messages stay within the banner/dialog. Dialog content scrolls inside the available visual viewport when needed; close/primary actions remain reachable. |
| Settings — Data and backup | Keep one Data surface. Backup export/import controls are one row. The selected backup flow becomes an inline disclosure/subsection separated from that row; no card around the summary, merge/replace choices, notice, progress, or action buttons. | Export/Import first. When a backup is selected: summary and skipped-record warning; Merge/Replace choice; policy explanation; Import backup and Cancel actions. | Busy/progress, success, and error feedback remain inline in the Data surface. Preserve backup validation, profile scope, provider-aware import, merge/replace semantics, atomicity, and cancellation. Do not change backup data or workflow behavior. |
| Account — Sign up / Sign in | Keep one form surface per authentication task. A selected profile's identity summary should be inline within the sign-in form rather than an unrelated card above it. If multiple saved profiles are shown, group them as connected choices within one account-selection surface. | Heading/context; required fields; inline local-account warning; primary submit; then secondary navigation links. For saved profiles, profile choice precedes the password form. | Validation errors and notices remain inline with the form. Preserve local-only authentication, password validation, sign-in behavior, and the absence of a recovery service. |
| Account — Profile picker | Keep one selectable tile per profile and one Add profile tile. The grid and outer layout remain transparent; do not wrap the entire grid in a card. | Profile identity/status; selection action. Add profile remains a separate selectable tile with current limit state. Footer navigation remains secondary. | Keep the full-screen background/scrim behavior and accessible keyboard selection. Tiles remain usable without hover and reflow using content width. Preserve current profile limits and sign-in routing. |
| Account — Account settings | Keep the layout wrapper transparent. Retain a separate surface only for an independently submittable task: profile details/avatar, password change, shared picker background, and destructive account deletion. Fields remain form controls, not nested cards. | Profile details/save; password change; shared background; destructive deletion last. Sign out and navigation remain separate secondary actions. | Validation, upload, and save feedback stay inside the relevant task surface or inline immediately beside it. Keep destructive confirmation and password requirement explicit. Preserve account data deletion scope, backup-file exception, and all existing local persistence behavior. |
| Account — Corrupt data recovery | Keep one recovery content region; do not nest the recovery message and actions in multiple cards. | Explain the state and preservation behavior; offer export of damaged data as a safety action; make Preserve data and repair the recovery action; Back to app remains secondary. | Errors remain inline. Preserve the current recovery mechanics and the damaged-record export behavior. |
| Update banner | Keep one transient banner surface with inline status, progress, and error. Do not place a separate error card or progress card inside it. | Status/icon and concise explanation; progress if active; primary Retry/Update/Download action; Later secondary. A signature-verification block remains clearly non-actionable for installation. | Preserve the existing check-error, available, downloading, install-error, and blocked states. Banner layout may reposition but must not change updater verification or install semantics. |
| Update dialog | Keep one dialog surface with a single scrollable body and inline state content. No nested status cards. | Dialog title/close; checking/current/available/error message; release notes/progress where present; phase-specific primary action and Close/secondary action. | Keep focus containment/return, Escape behavior when allowed, and bounded scrolling. Recalculate available space when the visual viewport or keyboard changes. |
| Installer window | Treat InstallerScreen as a separate standalone window/mode, not as another app route or shell page. Keep one main form/result region with inline options, progress, and errors. | Titlebar/window controls; setup/uninstall heading and explanation; directory/options; primary install/uninstall; progress/error; completion message and Close. | Keep the installer's separate titlebar/window behavior and short-window scrolling. Preserve install/uninstall operations and data-retention choices. |
| Shared menus, popovers, dialogs, and notices | One panel per overlay/dialog. Menu items and dialog content remain flat. Notices and confirmation text are inline unless the interaction itself is an independent dialog. | Clear heading/context; content; primary action; secondary/dismiss action. Keyboard order and focus return follow #244/#243. | Keep overlays within the visual viewport and safe areas. Error and loading states must not push critical actions out of view. |
| Shared empty, loading, and error states | Keep shared state primitives visually singular. A state message rendered inside an existing section must not add a second card wrapper. Skeletons mirror the geometry of the content they replace. | State heading/message first; recovery action where one already exists; no unrelated secondary action. | Retain semantic status/alert roles and accessible announcements. Shared state presentation is owned by Workstream 1; individual screens supply their existing content and callbacks. |

### 3.1 Explicit nested-surface examples from #242

| Required example | Current pattern | Required hierarchy decision |
|---|---|---|
| Anime extra metadata | One outer metadata surface with individually surfaced metadata items | Remove the outer/inner double treatment. Use one flat definition list/grid with label/value hierarchy and subtle separators. Keep source attribution as a link in the same flow. |
| Settings groups | One settings-card containing connected settings-row children | Preserve. The group surface is meaningful; child rows stay flat and separated. |
| Backup import | Data surface, then nested import region, summary/notice/action wrappers | Keep the Data surface. Make the import flow an inline disclosure/subsection. Use no more than one restrained inner background when it materially separates the expanded task; summary, warnings, controls, and notices remain flat. |
| Account/profile management | Multiple account-card surfaces within account-layout | Keep account-layout transparent. Retain surfaces only for independent forms/tasks. Remove wrappers around individual fields and combine a selected-profile summary with its sign-in task. |
| Watch sidebar | One sidebar surface with episode rows | Preserve the one panel and connected rows. Do not convert each episode into a floating card. |
| Catalogue and related anime | One card per title | Preserve one card per independently selectable title. The grid/rail is transparent; card actions remain controls associated with that title. |
| Episode grid | One EpisodeCard containing thumbnail, metadata, and actions | Preserve one tile. Artwork, progress, tags, and title are parts of the play action; watched state remains a separate focusable control within the same tile. |
| Profile picker | One tile per profile | Preserve one tile per selectable profile and the Add tile. The picker container/grid stays transparent. |
| Browse filters | One grouping surface around related filters | Preserve one compact filter region. Inputs/selects are controls; do not surface every filter independently. |

### 3.2 Main and secondary action order

This is an ordering contract, not permission to change actions or destinations.

| Context | Main action | Secondary action(s) | Must remain unchanged |
|---|---|---|---|
| Catalogue/rail title | Open title or resume the represented episode | Add/remove Watchlist, Favorite, remove Continue Watching | Provider/media identity and current navigation behavior |
| Anime details | Play first episode or movie | Watchlist, Favorite; season/search/pagination are supporting controls | Existing first-episode/movie selection and saved-list behavior |
| Episode tile | Play/select episode | Mark watched/unwatched | Episode identity, progress, filler metadata, watched state |
| Watch page | Player interaction | Previous/Next episode, episode-list selection | Player, source selection, autoplay, progress and history |
| Browse | Choose content/filter/sort | Reset filter and pagination | Existing query/filter route semantics |
| Watchlist/History | Open title/episode | Remove from list where currently supported | Existing persistence, disabled provider links, sorting and progress |
| Settings section | Perform the specific setting/update/import action | Refresh, cancel, remove/reset, close as appropriate | Preferences, provider, updater and backup semantics |
| Account | Submit the current profile task | Switch profile, sign out, navigate, export recovery data | Local auth, profile identity, deletion scope and recovery |
| Installer | Install or uninstall | Browse path, options, cancel/close | Native installer mode and data retention semantics |

## 4. Proposed implementation workstreams

The implementation is intentionally limited to **three** cohesive workstreams. These are proposed ownership contracts, not issues or implementation PRs. No implementation issue or PR is being created by this planning artifact.

### Workstream 1 — App shell, shared foundations, and global state presentation

**Purpose:** implement the approved shell/navigation composition and the shared visual/state primitives consumed by the other two workstreams. This workstream is the sole integration owner for the CSS import graph.

**Owned application files**

- **src/App.tsx** — shell composition only: topbar/navigation presentation, contextual search placement, account menu placement, global state placement, and screen mounting boundaries. Route parsing, navigation-history operations, deep-link handling, provider identity, and account operations are behavior-frozen.
- **src/styles.css** — the sole owner of stylesheet imports and CSS cascade order. Other workstreams submit import/order requests through the integration contract; they do not edit this file.
- **src/styles/foundation.css** — implementation of the approved semantic foundation from #244. Do not invent or independently revise tokens in this workstream. Preserve the existing player-scoped compatibility mapping.
- **src/styles/layout.css** — topbar, toolbar, navigation shell/drawer, account popover positioning, and app-shell composition.
- **src/styles/responsive.css** — shell-level responsive integration and shared responsive rules. This file is exclusive to this workstream because it currently contains shell, content, episode, and player-scoped media rules. The existing player-scoped compatibility/interaction blocks are protected: do not retheme or behavior-edit them as part of this redesign.
- **src/styles/shared-status.css** — shared notice, empty/error, warning, image-placeholder, and shared status presentation. The other workstreams consume these primitives rather than defining competing global variants.
- **src/styles/window-controls.css** and **src/components/WindowControls.tsx** — native window-control presentation and hit/focus behavior only; preserve Tauri window operations.

**Excluded files/components**

- All screen-specific files and styles owned by Workstreams 2 and 3.
- **src/main.tsx** and the standalone installer launch decision.
- **src/components/Player.tsx**, **src/styles/player.css**, **src/components/EmbeddedPlayer.tsx**, **src/components/Ambient.tsx**, and **src/styles/ambient.css**.
- **src/components/Icon.tsx**, **src/components/Img.tsx**, and **src/components/ProfileAvatar.tsx** are shared stable primitives and are read-only for this workstream.
- All **src/lib/**, **src-tauri/**, **scripts/**, package/workflow configuration, provider/account/backup/update logic, and routing semantics.

**Dependencies and integration order**

1. The approved decisions in #242, including explicit reconciliation of the provisional #243/#244 proposals.
2. Establish the semantic-token, shell, and shared-state class contracts before the other workstreams integrate their screen compositions.
3. Publish the shared-state and layout contract to Workstreams 2 and 3. Any new global primitive belongs here, not in a screen stylesheet.
4. Own the final **src/styles.css** import/cascade integration. Remove superseded declarations at their existing owner; do not add permanent late overrides as a substitute for migration.

**Acceptance criteria**

- The shell follows the approved #243 navigation/layout decisions without adding routes or changing destination semantics.
- Global Search is available only on Home, Search, and Browse; unrelated screens do not reserve a blank search row.
- Sidebar/drawer/toolbar transitions preserve the current route, query, filters, navigation history, and focus expectations.
- Window-control and drag-region hit areas remain separate and operable.
- Shared error/empty/notice states have one consistent owner and do not create nested notice cards.
- The stylesheet import graph has a documented, deterministic order with no new duplicate override layer.
- The player compatibility mapping and player-specific responsive rules remain behavior-compatible and isolated.

**Verification**

- Existing tests: **src/App.navigation.test.tsx**, **src/App.retry.test.tsx**, **src/components/WindowControls.test.tsx**.
- Commands: **npm run typecheck**, **npm run build**, **npm run test:components**, **npm run test:deep-links**, and **npm run test:player-design-isolation**.
- Exercise the #243 shell viewports on both sides of each proposed transition; test resize without losing navigation state.
- Verify keyboard-only, pointer, touch-only, and hybrid input, focus return, contextual search, long translated labels, and reduced motion.

### Workstream 2 — Discovery, title details, catalogue, and watch composition

**Purpose:** implement the screen-level content hierarchy for Home/Search/Browse, Anime details, Watch, Favorites, Catalogue cards/rails, and episode tiles. It owns the shared catalogue and episode presentation used across those screens.

**Owned screen files**

- **src/screens/HomeScreen.tsx**
- **src/screens/SearchScreen.tsx**
- **src/screens/BrowseScreen.tsx**
- **src/screens/AnimeScreen.tsx**
- **src/screens/WatchScreen.tsx**
- **src/screens/FavoritesScreen.tsx**
- **src/screens/ScreenStates.tsx** — AnimeSkeleton and WatchSkeleton only.

**Owned component files**

- **src/components/Catalog.tsx** — CardGrid, Rail, card/rail skeletons, and catalogue error state usage.
- **src/components/EpisodeCard.tsx**
- **src/components/BrowseSelect.tsx**
- **src/components/FavoriteButton.tsx**

**Owned stylesheets**

- **src/styles/cards.css**
- **src/styles/catalog.css**
- **src/styles/favorites.css**
- **src/styles/anime.css**
- **src/styles/watch.css**

The entire **favorites.css** file belongs to this workstream because it currently contains both Favorites-page rules and shared Catalogue/FavoriteButton rules that also affect other screens. No other workstream may change it.

**Excluded files/components**

- **src/App.tsx**, **src/styles.css**, **src/styles/foundation.css**, **src/styles/layout.css**, **src/styles/responsive.css**, **src/styles/shared-status.css**, and all Workstream 3 screen/style files.
- **src/components/Player.tsx**, **src/styles/player.css**, **src/components/EmbeddedPlayer.tsx**, and all player logic. WatchScreen may compose the existing player region, but may not redesign its internal controls or change its behavior.
- Player-scoped rules currently inside **src/styles/responsive.css** are protected and remain owned by Workstream 1.
- **src/lib/**, routes, provider contracts/capabilities, watch/progress persistence, filler metadata, and all native configuration are excluded.

**Dependencies and integration order**

1. Consume the approved shared tokens, layout contract, and shared state primitives from Workstream 1.
2. Keep component props and callbacks stable. If a visual change appears to require a new data field, route, provider capability, playback operation, or account action, stop and request a separate functional issue after the parent plan is approved.
3. Workstream 1 alone updates **src/styles.css** if a stylesheet import/order change is required.
4. Coordinate only through the documented shared component contracts below; do not edit Workstream 1 or Workstream 3 files.

**Acceptance criteria**

- Home, Search, and Browse retain their existing data/action semantics and share one Catalogue card/rail hierarchy.
- Anime details uses one hero composition, flat extra metadata, one EpisodeCard per episode, and a separate related-title section.
- Watch retains its toolbar/player/episode-list order and uses the approved responsive composition without changing the Player subsystem.
- Favorites uses the same Catalogue card implementation as Home/Search/Browse.
- Empty/loading/error states stay in their relevant section and preserve existing Retry/empty actions.
- Catalogue/profile identity, Watchlist/Favorite actions, progress, artwork fallback, watched/filler badges, episode selection, season selection, and pagination continue to use their existing data and callbacks.
- No nested thumbnail/text/status cards are introduced. Essential item actions are reachable without hover.
- No changes are made to provider selection/capability behavior delivered by #227.

**Verification**

- Existing tests: **src/screens/AnimeScreen.test.tsx**, **src/screens/CatalogScreens.test.tsx**, **src/screens/WatchScreen.test.tsx**, **src/screens/FavoritesScreen.test.tsx**, **src/components/Catalog.content-visibility.test.tsx**, **src/components/Catalog.watchlist.test.tsx**, **src/components/EpisodeCard.test.tsx**, **src/components/EpisodeCard.accessibility.test.tsx**, and **src/components/FavoriteButton.test.tsx**.
- Commands: **npm run typecheck**, **npm run build**, **npm run test:components**, and **npm run test:player-design-isolation**.
- Exercise the #243 content-width transitions for Anime details and Watch; include Arabic, English, mixed-script titles, narrow content, long metadata, phone landscape, and enlarged text.
- Verify pointer, touch-only, keyboard-only, visible focus, non-hover access to all actions, and all loading/empty/error states.
- Confirm the final diff does not modify **Player.tsx**, **player.css**, or any protected player behavior.

### Workstream 3 — Personal library, settings, accounts, and system/update surfaces

**Purpose:** implement hierarchy for the library and schedule screens, preferences/provider status, local account/profile flows, update UI, and the standalone installer. These are cohesive user-management and system tasks with their own tests and state transitions.

**Owned screen files**

- **src/screens/HistoryScreen.tsx**
- **src/screens/WatchlistScreen.tsx**
- **src/screens/ScheduleScreen.tsx**
- **src/screens/SettingsScreen.tsx**
- **src/screens/AccountScreen.tsx**
- **src/screens/InstallerScreen.tsx**

**Owned component files**

- **src/components/UpdateBanner.tsx**
- **src/components/UpdateWindow.tsx**

**Owned stylesheets**

- **src/styles/history.css**
- **src/styles/watchlist.css**
- **src/styles/schedule.css**
- **src/styles/settings.css**
- **src/styles/installer.css**
- **src/styles/update-banner.css**

**Excluded files/components**

- **src/App.tsx** and its screen mounting/route contracts. The existing UpdateBanner mount and Settings-to-UpdateWindow callback contract remain stable; this workstream does not change the shell.
- **src/styles.css**, **src/styles/foundation.css**, **src/styles/layout.css**, **src/styles/responsive.css**, **src/styles/shared-status.css**, and every Workstream 2 stylesheet/component.
- **src/screens/FavoritesScreen.tsx** and **src/styles/favorites.css** are owned exclusively by Workstream 2.
- **src/components/ProfileAvatar.tsx**, **src/components/Icon.tsx**, **src/components/Img.tsx**, **src/components/Ambient.tsx**, and **src/styles/ambient.css** remain shared/stable and are not modified.
- All **src/lib/** account, preferences, backup, update, provider, and library logic; all **src-tauri/**, **scripts/**, and native installer/update behavior.

**Dependencies and integration order**

1. Consume the approved shared tokens, shell contract, and shared status primitives from Workstream 1.
2. Keep the existing component mount/prop interfaces from App.tsx stable. If a composition proposal appears to require changing account/provider/update/backup behavior, stop rather than extending a visual task.
3. Do not reuse or restyle Catalogue components directly; Favorites remains in Workstream 2. History/Watchlist/Schedule own their own presentation.
4. Workstream 1 alone updates **src/styles.css** if stylesheet import/order changes are needed.

**Acceptance criteria**

- History is a connected list; Watchlist retains one independent entry per saved title; Schedule retains expandable entries with connected release rows.
- Settings sections retain one meaningful group surface with flat setting rows. Provider selection and provider-health presentation are visually grouped without changing provider behavior.
- Backup import is an inline disclosure inside the existing Data surface; Merge/Replace, validation, cancellation, and notices keep their current meaning.
- Account/profile layout wrappers are transparent; independent forms/tasks retain separate surfaces; profile tiles remain single independent selectable tiles.
- Corrupt-data recovery, local authentication, password change, sign-out, account deletion, shared background, and data-retention semantics remain unchanged.
- Update banner/dialog and installer remain singular surfaces with inline phase states, readable progress/errors, and reachable actions.
- No changes are made to provider selection/capability behavior delivered by #227 or to the player.

**Verification**

- Existing tests: **src/screens/HistoryScreen.test.tsx**, **src/screens/WatchlistScreen.test.tsx**, **src/screens/ScheduleScreen.test.tsx**, **src/screens/SettingsScreen.test.tsx**, **src/screens/AccountScreen.test.tsx**, **src/screens/InstallerScreen.test.tsx**, and **src/components/UpdateBanner.test.tsx**.
- Commands: **npm run typecheck**, **npm run build**, **npm run test:components**, and **npm run test:installer-art**.
- Verify connected rows, expansion/loading/error/retry/empty schedule states, backup import choices and cancellation, account forms, profile selection, destructive confirmation, updater phases, and installer completion/failure.
- Exercise keyboard focus, screen-reader labels/states, touch actions without hover, narrow/short viewports, Arabic and long user-generated labels.
- Confirm no provider, account storage, backup, updater, native installer, or player logic files are changed.

## 5. Exclusive ownership and shared-component contracts

The following rules prevent competing workstreams from editing the same file or redefining the same primitive.

| Shared contract | Single owner | Other workstreams |
|---|---|---|
| Semantic tokens and base theme mapping | Workstream 1 — foundation.css | Consume only; do not add competing token definitions or screen-level global overrides. |
| Shell, navigation, contextual search, route mounting | Workstream 1 — App.tsx and layout.css | Preserve current props/callbacks and route semantics. |
| CSS import order and cascade integration | Workstream 1 — styles.css | Request import/order integration; never edit the aggregator. |
| Global empty/error/notice primitives | Workstream 1 — shared-status.css | Supply existing content/callbacks and consume the shared class contract. Do not create parallel global empty/error card styles. |
| Cross-shell responsive integration | Workstream 1 — responsive.css | Keep screen-specific responsive rules in each owned stylesheet. The existing player-scoped compatibility rules in responsive.css remain protected. |
| Native window controls | Workstream 1 — WindowControls.tsx and window-controls.css | Do not duplicate native controls or change Tauri operations. |
| Catalogue cards, rails, poster skeletons, and save actions | Workstream 2 — Catalog.tsx, FavoriteButton.tsx, cards.css, catalog.css, favorites.css | Workstream 3 does not restyle or wrap Catalogue components. |
| Episode tiles and episode-row presentation | Workstream 2 — EpisodeCard.tsx, anime.css, watch.css | Workstream 3 does not change episode-card ownership. |
| Settings/account/library/update/installer surfaces | Workstream 3 — its listed screens/components/styles | Workstreams 1 and 2 do not edit those screen/style files. |
| Player presentation and behavior | Existing Player subsystem remains isolated; no redesign workstream owns Player.tsx or player.css | All workstreams preserve it. Any required player change needs a separate functional/design decision and explicit parent approval. |

### 5.1 CSS collision controls

The current import graph places **catalog.css** after several other screen styles. **favorites.css** contains shared card/favorite selectors, and **responsive.css** mixes shell, content, episode, and player-scoped rules. These are explicit migration risks.

- Workstream 1 alone controls the import order in **src/styles.css**.
- Workstream 2 alone controls **cards.css**, **catalog.css**, **favorites.css**, **anime.css**, and **watch.css**. In particular, **favorites.css** must remain one owned file because its selectors are not limited to FavoritesScreen.
- Workstream 3 alone controls **history.css**, **watchlist.css**, **schedule.css**, **settings.css**, **installer.css**, and **update-banner.css**.
- Workstream 1 alone controls **responsive.css** and **shared-status.css**. Screen-specific responsive refinements belong in the owning screen stylesheet; they must not be added as another shared late override.
- Every selector should have one intentional source of truth. Remove superseded declarations at the owning file rather than leaving permanent duplicate declarations later in the import chain.
- A workstream must not “temporarily” edit another workstream's stylesheet to finish its own PR. Raise an integration request to the owner instead.

### 5.2 Stable shared primitives and protected subsystems

The following are consumed as shared or behavior-sensitive primitives and are excluded from the three visual ownership sets unless a new, separately approved scope is created:

- **src/components/Icon.tsx**, **src/components/Img.tsx**, and **src/components/ProfileAvatar.tsx**.
- **src/components/Player.tsx**, **src/styles/player.css**, **src/components/EmbeddedPlayer.tsx**, **src/components/Ambient.tsx**, and **src/styles/ambient.css**.
- **src/main.tsx**, which selects the regular app or the standalone installer mode.
- All **src/lib/**, Rust/native code under **src-tauri/**, and build/preparation scripts under **scripts/**.
- Provider capability/selection, playback source selection, player lifecycle, playback progress, filler metadata, local-account storage/authentication, backup serialization/import/export, updater signature checks, and installer operations.

The fact that a file is excluded is intentional: a visual task may change how a state is arranged, but not the underlying function or its data contract.

## 6. Dependency order and integration gates

1. **Parent approval gate:** #242 reviews the combined #243/#244/#245 proposals and confirms the product decisions that remain provisional. No implementation issue or PR is opened before this gate.
2. **Foundation/shell:** Workstream 1 establishes the shared token, shell, state, responsive, and CSS-import contracts. It must preserve Player and route behavior.
3. **Screen implementation:** Workstreams 2 and 3 may proceed in parallel after the shared contract is published and stable. Their file sets do not overlap. Both consume Workstream 1 primitives and must not create local replacements.
4. **Integration:** Workstream 1 integrates any approved stylesheet import/order changes. Each workstream validates its own existing tests before cross-screen regression.
5. **Final review:** compare the implementation against the consolidated #242 checklist and the verification plan below. Any functional defect discovered during visual work is stopped and raised as a separate functional issue; it is not folded into a visual PR.

No implementation issues are created by this document. The ownership map is a proposal for the later issue breakdown.

## 7. Consolidated review and verification checklist

### 7.1 Hierarchy and composition

- [ ] Every screen and section in §3 has one explicit keep/flatten/remove/connected-list decision.
- [ ] All nested-surface examples from #242 are addressed in §3.1.
- [ ] Independent selectable entities have one surface each; grouping wrappers remain transparent.
- [ ] Main and secondary action order is documented in §3.2 and remains consistent with existing behavior.
- [ ] No status, notice, loading, or error block creates an unnecessary card inside a meaningful parent surface.
- [ ] Settings keeps flat connected rows; backup import remains an inline disclosure.
- [ ] Watch keeps one sidebar panel with connected episode rows.
- [ ] Catalogue, profile, and episode entities retain only their justified single item surface.
- [ ] Provider settings presentation does not reimplement or change #227.

### 7.2 Responsive and accessibility reconciliation

- [ ] Screen composition uses #243's approved adaptive layout decisions; no new breakpoint values are introduced here.
- [ ] Visual treatment and control hit areas use #244's approved semantic/accessibility contract; no token or size system is redefined here.
- [ ] All required #243 viewports and widths on both sides of each proposed transition are exercised during implementation.
- [ ] Search appears only on Home/Search/Browse.
- [ ] Arabic, English, mixed Arabic/Latin content, long titles, long metadata, and 200% text resizing do not clip or overlap.
- [ ] Pointer, touch-only, keyboard-only, and hybrid input expose the same essential actions.
- [ ] No essential action depends on hover. Focus remains visible and is not obscured by fixed navigation, popovers, dialogs, or banners.
- [ ] Reduced-motion behavior is respected.
- [ ] Android system-bar/display-cutout and safe-area ownership from #243 is preserved without applying insets twice.
- [ ] Tauri drag regions remain separate from interactive controls.

### 7.3 Behavior-preservation regression

- [ ] Route parsing, deep links, navigation history, contextual search query, filters, and back behavior remain unchanged.
- [ ] Provider selection, capability reporting, and provider health behavior remain unchanged; #227 is not reimplemented.
- [ ] Media/provider identity, catalogue opening, Watchlist/Favorite persistence, and disabled unsupported-provider navigation remain unchanged.
- [ ] Playback source selection, controls, fullscreen, Picture-in-Picture, quality/server selection, autoplay, skip behavior, and progress retention remain unchanged.
- [ ] Account sign-up/sign-in, profile switching, local persistence, password changes, sign-out, deletion, and corrupt-data recovery remain unchanged.
- [ ] Backup validation, profile scope, provider-aware atomic import, Merge/Replace, cancellation, and export remain unchanged.
- [ ] Update signature verification, update download/install, Android APK flow, and installer data-retention behavior remain unchanged.
- [ ] The player files and protected player-specific CSS remain untouched by these visual workstreams.

### 7.4 Required implementation validation

- [ ] Each workstream runs its listed focused tests, **npm run typecheck**, and **npm run build**.
- [ ] The full component suite **npm run test:components** passes after integration.
- [ ] **npm run test:player-design-isolation** passes and the Player diff remains empty.
- [ ] Windows desktop and Android build/workflow checks pass. A web build alone is not evidence of native-window or Android inset correctness.
- [ ] Windows and Android runtime/device checks are performed for their configured targets. No current macOS or iOS/iPadOS build path is claimed by this plan.
- [ ] The final cross-screen review covers every loading, empty, error, and success state listed in §3, not only the default populated view.

## 8. Open decisions and risks for #242

### 8.1 Unresolved cross-reference conflicts — parent decision required

The review compared the radius/shape guidance directly instead of treating the merged child document as an automatic override of the parent brief. The differences below are recorded for #242 to decide. **No radius value or exception is selected by this PR.**

| Conflict | #242 reference | #244 reference | Why the wording conflicts or remains ambiguous | Required decision in #242 |
|---|---|---|---|---|
| Menu/popover container versus menu controls | §3, “Corner radius and shape”: “Popovers: 6–8px.” The same section keeps inputs, standard buttons, and icon buttons square by default. | §4.3: `shape.control = 0px` explicitly includes “menus”; §6 maps “Menu/popover” to a raised surface, border when needed, and popover elevation, but does not define a separate container radius. | #242 gives the floating popover a 6–8px radius; #244's shared control shape includes menus at 0px. It is unclear whether “menus” means the opener/item controls, the floating menu container, or both. | Explicitly define the radius of the popup container separately from its opener button and option rows, or choose another single rule. One **candidate only** is to keep the menu-opening buttons and menu items square (0px) while allowing the floating popover container itself to use the #242 6–8px radius. This is not a final design decision and must be approved in #242. |
| Content/episode card and poster shape | §3, “Corner radius and shape”: content/episode cards use 6–8px where image/content clipping benefits; the catalogue guidance also specifies a 6–8px poster radius. | §4.3 defines both `shape.surface = 0px` for shared panels/content surfaces and `shape.card = 0px` for cards. | The parent allows rounded content/card clipping, while the child defines shared surface/card shapes as square. The two references do not say whether the radius applies to the outer actionable tile, the artwork clipping only, or both. | Decide separately whether the outer card/tile and its poster/artwork clipping share one shape or have distinct semantic shapes. Do not assume that the #244 square token silently removes the #242 6–8px content-card/artwork guidance. |
| Dialog container shape | §3, “Corner radius and shape”: dialogs use 8–12px. | §4.3 sets `shape.surface = 0px` for shared panels/content surfaces; §6 maps dialogs to default/raised surfaces and a measured boundary but does not state a dialog-specific radius. | A dialog is a surfaced overlay, but #244 does not explicitly say whether the general zero-radius surface token overrides the parent's dialog-specific radius. | Confirm whether dialogs retain their own 8–12px semantic exception or use the shared zero-radius surface shape. Keep this separate from the 6–8px popover decision. |

### 8.2 Cross-reference checks that appear compatible

These points were checked because their values differ in precision or wording, but the source documents do not establish a direct contradiction:

| Topic | Comparison | Audit result |
|---|---|---|
| Responsive shell thresholds | #242 §3 describes approximate starting ranges around 1100px and 768px and explicitly calls them initial hypotheses. #243 §2.2 refines these into proposed shell transitions at 1120px, 832px, and 720px, with separate content thresholds at 880px and 640px. | Refinement, not a direct conflict: #242 labels its ranges as starting points and #243 provides the more detailed proposal. Keep all values provisional until #242 accepts them; do not create a second breakpoint set here. |
| WebView hit-area targets | #242 §2 suggests desktop icon-button hit areas of 28–32 CSS px and phone touch areas of 44–48 CSS px as starting targets. #244 §5.3 proposes 32×32 CSS px desktop minimums and 48×48 CSS px touch minimums, and separates hit area from visible artwork. | Compatible narrowing of the starting range, not a unit conversion. #244 explicitly warns that CSS px, Apple pt, and Android dp are not interchangeable. Final project targets remain subject to #242 approval and device verification. |
| Switch track shape | #242’s Component-by-component targets → Shared controls specifies a rounded switch track and circular thumb. #244 §4.3 keeps `shape.control = 0px` for switches but separately reserves `shape.pill` for a semantically appropriate capsule/track. | The references provide a possible semantic mapping: a pill shape may apply to the track only, while the containing button/hit target remains a square control. This is a compatible exception, not permission to round the whole switch control; implementation should follow the explicit token map after #242 approval. |
| Player isolation and local radii | #242's Watch/player section asks that player radii be aligned deliberately and describes player-specific visual treatments. #244 §1 and §6 keep player colors, radius, typography, controls, and overlays inside the player subsystem rather than inheriting app tokens automatically. | Compatible boundary: the player can be reviewed as its own visual subsystem without routing it through global app shape tokens. Preserve the existing player isolation and do not change playback behavior. |
| Phone Library grouping and contextual search | #242 proposes evaluating a small set of frequent destinations and grouping less-frequent library destinations. #243 §4 proposes Home, Browse, Schedule, and a Library group that opens only the existing History, Favorites, and Watchlist routes; search remains contextual to Home/Search/Browse. | Compatible refinement of the product brief. The Library group must not introduce a route or synthetic navigation destination. |

### 8.3 Remaining product and implementation risks

| Item | Current status | Required resolution |
|---|---|---|
| #243 proposed shell transitions and phone Library grouping | Merged proposal, not formally reviewed in GitHub | Confirm the thresholds and grouping in #242 before implementation. The grouping must use existing destinations only. |
| #244 proposed tokens, hit-area targets, and contrast mapping | Merged proposal, not formally reviewed in GitHub | Confirm the visual/accessibility contract in #242. Keep runtime/device checks pending until actually performed. |
| Provider settings selector and health display | Currently split across two settings-card regions | Confirm the one-group composition in this document; do not change selection or health logic. |
| Selected-profile summary during sign-in | Currently a separate account-card above the password form | Confirm that the summary should be inline in the sign-in task without changing sign-in behavior. |
| Cross-cutting CSS ownership | Import order and selector ownership are spread across files | Adopt the exclusive file map in §4/§5 before any implementation issues are opened. |
| Player rules in responsive.css | Shared responsive file currently contains player-scoped rules | Preserve them exactly during shell migration; require a separately approved scope for any player change. |
| Runtime/accessibility verification | Not performed by the planning PRs | Verify in later implementation on configured Windows/Android targets and assistive/input modes. Do not claim conformance based only on design tables. |

## 9. Completion status

- Screen inventory and surface hierarchy audit: **prepared for review**.
- Required nested-surface examples: **addressed**.
- Screen content/action/state ordering: **documented**.
- Three-workstream ownership/dependency/verification map: **documented with exclusive file ownership**.
- Application implementation, source changes, test changes, and native changes: **not performed**.
- Runtime/device verification: **not performed**.
- Final product/design approval: **pending #242**.

This plan is an implementation boundary proposal. It does not authorize work to begin, create implementation issues, or permit a workstream to modify files outside its ownership.