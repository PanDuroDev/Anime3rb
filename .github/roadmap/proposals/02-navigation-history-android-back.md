# Navigation history and Android Back

## Implemented behavior

The app now owns a typed, in-memory navigation history for Home, Search, Browse, Anime, and Watch. History entries contain serializable destination state only; React components, fetched objects, callbacks, DOM nodes, and player resources remain outside the stack.

The shared navigation helper provides:

- `push` when entering another destination. A push after Back truncates the abandoned path, and an identical current destination is not duplicated.
- `replace` for in-place changes. Browse pagination, Search's editable draft, Anime episode filtering/pagination, and Watch Previous/Next replace the current entry rather than growing the stack.
- `back` to restore the previous destination. Root Back is a no-op in the history helper so the platform layer can apply its own exit behavior.

Search keeps both the submitted query and its editable input draft. Browse stores its current catalogue page. Anime stores its episode search and page, so opening Watch and returning does not discard that context. Watch episode changes replace the active Watch destination, while the Watch Back button uses the same history operation as Android Back.

## Android system Back

On Tauri Android, the app registers `onBackButtonPress` from `@tauri-apps/api/app`. It routes the event through the same `back` callback used by the Watch UI. At the root it calls `exit(0)`, with duplicate exit requests guarded until the exit fails or navigation resumes. The listener is unregistered when the app navigation owner unmounts.

A dedicated Android-only capability for the `main` window grants `core:app:allow-exit`; the shared `default` capability and the `ambient` window do not receive this extra permission. No custom Kotlin bridge or Activity Back override is added. Desktop and browser behavior are unchanged.

## Watch / Player lifecycle

Watch remains conditionally mounted from the current destination. Leaving Watch therefore unmounts Player rather than keeping a hidden playback instance in history. Player's existing cleanup removes its event listeners, clears timers and animation frames, releases pending media callbacks, resets Android fullscreen/system UI state, and clears the Android keep-screen-awake flag. Playback progress rules are unchanged.

## Tests

- Unit tests cover root behavior, nested Back, in-place replacement, duplicate destinations, and pushing after Back.
- App integration tests cover Search query restoration, Anime episode-filter restoration, Watch episode replacement, Android Back routing, root exit, and Browse page restoration.

## Coordination with URL navigation

This PR establishes the route-independent navigation state. The extracted Home, Search, Browse, Anime, and Watch modules remain presentation/data boundaries; `App.tsx` owns the history and passes route-backed state and callbacks into them. Anime episode search and pagination are controlled by the navigation entry, so Watch can unmount Player and Back can restore the exact Anime state. The Player media lifecycle extracted in #111 remains unchanged. PR [#79](https://github.com/PanDuroDev/Anime3rb/pull/79) should consume this model when it adds URL serialization and browser-history synchronization; #78 does not depend on #79.

## Out of scope

No URL routes/deep links, browser-history integration, navigation redesign, or playback-progress changes.
