## Problem

`App.tsx` currently stores one active `View` and `go()` replaces it with `setView()`. There is no app-owned navigation stack. The Watch page's visible Back button constructs an Anime view directly, so it cannot restore the Search query or Browse page from which the user arrived. Android system Back is not connected to the app's destination state.

The existing destination data is already explicit in the `View` union: Home, Search with a query, Browse with a page, Anime with a canonical URL, and Watch with an anime URL and episode number.

## Goal

Define one in-memory navigation-history contract for the existing destinations and use it for both in-app Back and Android hardware/gesture Back.

## Navigation-state contract

Use a typed, serializable destination model based on the current `View` union:

| Destination | State that must be restored |
| --- | --- |
| Home | No route parameters |
| Search | The submitted query, not an unrelated draft input value |
| Browse | The current page number |
| Anime | The canonical anime URL and any detail-list query/page state that the implementation chooses to preserve |
| Watch | The canonical anime URL and selected episode number; preserve sidebar query/page state if it is part of the returned screen context |

History entries contain destination data only. Do not store React elements, callbacks, DOM nodes, media elements, fetched response objects, or Player instances in the history stack. Existing caches and playback-progress storage remain separate.

### Operations

- **push(destination):** add a new logical destination. Use when entering a different screen, such as opening an anime from Search/Browse or opening Watch from Anime. When pushing after Back, discard any forward entries. Do not append an identical current destination.
- **replace(destination):** update the current logical entry without growing history. Use for in-place state changes such as Browse pagination, resubmitting a query while already on Search, and Previous/Next episode changes within the current Watch visit.
- **back():** move to the preceding entry and restore its complete destination state. It must be a no-op only when the caller explicitly handles the root case; it must never fabricate a Home entry or silently jump to a default screen.

The initial app destination is the single root entry. In-place controls such as player settings, seeking, and opening/closing player menus do not create navigation entries.

## Android system Back

Use Tauri's supported `onBackButtonPress` API from `@tauri-apps/api/app` rather than adding a custom Kotlin-to-JavaScript bridge or overriding `MainActivity` back dispatch. The repository currently locks `@tauri-apps/api` at 2.12.5; this API is available from 2.9.0.

Register the listener for the lifetime of the app navigation owner and unregister it during cleanup. The listener must call the same `back()` operation used by the Watch page's visible Back control.

Tauri's `payload.canGoBack` describes WebView browser history, not this app-owned destination stack. Because URL routing/browser-history integration is explicitly outside this proposal, do not use that flag as the source of truth for app navigation. When the app-owned stack is at its root, invoke Tauri's `exit(0)` from `@tauri-apps/api/app` to preserve Android's normal exit behavior. Add only the required `core:app:allow-exit` capability to the main window if it is not already granted; do not rely on `plugin-process`, which this repository currently includes only for desktop targets.

The Android listener is platform-specific. Do not change desktop Back/close behavior or register duplicate listeners during React remounts.

## Watch-page lifecycle

Leaving Watch must remove the active Watch view and unmount its Player; history stores only the Watch destination, never a hidden live Player. Preserve and verify the cleanup already present in `Player.tsx`:

- Remove media, document, and window event listeners.
- Clear pending timers and animation frames.
- Remove pending media callbacks and release player-owned resources.
- Reset Android fullscreen/system-UI state and the keep-screen-awake flag on unmount.

Returning to a previous destination may reload its data through the existing request/cache layer. Do not change playback-progress retention, checkpoint timing, or resume rules in this proposal.

## Coordination with URL navigation

This proposal owns the framework-neutral destination and history contract. PR [#79](https://github.com/PanDuroDev/Anime3rb/pull/79) must consume that contract when it adds URL parsing and browser-history synchronization; **#78 does not depend on #79**. This removes the previous circular dependency. Keep URL serialization, deep links, and browser `pushState`/Forward behavior in #79.

The future runtime implementation must also coordinate edits to `App.tsx) with the screen-extraction work in PRs [#109](https://github.com/PanDuroDev/Anime3rb/pull/109) and [#110](https://github.com/PanDuroDev/Anime3rb/pull/110). This proposal does not take ownership of those extraction tasks.

## Acceptance criteria

- Search → Anime → Back restores the exact submitted Search query.
- Browse page N → Anime → Back restores Browse page N.
- Anime → Watch → Back restores the originating Anime destination.
- The visible Watch Back control and Android hardware/gesture Back use the same history operation.
- Previous/Next within a Watch visit does not add one history entry per episode; one Back returns to the originating screen.
- Repeated push/replace/back operations do not create duplicate current entries or corrupt the stack; pushing after Back discards stale forward entries.
- Back at the root exits Android exactly once and does not create a synthetic Home destination.
- Leaving Watch unmounts Player and clears its listeners, timers, animation frames, fullscreen state, and Android keep-screen-awake state.
- Unit tests cover root, nested, repeated, replace, and push-after-back transitions. Integration tests cover Search/Browse restoration and Watch Back. Android manual verification covers both the system button and gesture.
- Existing desktop navigation, playback-progress behavior, and URL/deep-link behavior remain unchanged.

## Out of scope

No URL routes/deep links, browser-history integration, navigation redesign, playback-progress changes, new player behavior, or implementation of the separate screen-extraction proposals.

**Planning only:** this PR changes this Markdown proposal file; runtime implementation and its tests belong in a follow-up implementation change after the navigation contract is agreed.
