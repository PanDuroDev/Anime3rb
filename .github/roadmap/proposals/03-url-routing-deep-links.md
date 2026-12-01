## Goal
Represent supported app destinations in validated URLs and open supported deep links inside the app.

## User benefit
Users can refresh, share, bookmark, or directly open a specific anime or episode, while Back and Forward restore the previous screen.

## Implemented route contract

| Destination | In-app URL |
| --- | --- |
| Home | `/` |
| Search | `/search?q=<query>` |
| Browse | `/browse?page=<page>` |
| Anime | `/anime/<slug>` |
| Watch | `/watch/<slug>/<episode>` |

The route parser accepts in-app paths, canonical Anime3rb title/episode URLs, and the `anime3rb://` custom scheme. It validates slugs, positive bounded page/episode numbers, search query size/control characters, query keys, duplicate parameters, and URL origins.

## Navigation and history
- Initialize the active screen from the current URL.
- Use `history.pushState` for destination changes and `popstate` to restore Back/Forward state.
- Replace the current Watch entry when switching episodes, avoiding a long trail of duplicate Watch entries.
- Restore route state from native deep links received at startup or while the app is running.
- Keep the extracted Home/Search/Browse/Anime/Watch modules and Player lifecycle boundaries intact; `App.tsx` remains the navigation owner.

## Native deep-link registration
- Register the `anime3rb://` custom scheme in Tauri desktop and Android configuration.
- Use the Tauri deep-link plugin to read startup URLs and handle incoming URLs.
- Use the single-instance plugin's deep-link integration on desktop so Windows forwards a second protocol launch to the existing app.
- Do not register HTTPS App Links: the project does not control the Anime3rb domain association file or production Android signing fingerprints.

## Acceptance and validation
- Unit tests cover route parsing, serialization, canonical URLs, custom URIs, and invalid inputs.
- App tests cover direct routes, route/history synchronization, popstate restoration, invalid routes, and startup deep links.
- CI validates Tauri deep-link configuration and permissions on Windows and Android; both native build jobs compile the plugin integration.
- Existing screen and player behavior remains behind the extracted screen/component contracts.

**Dependency coordination:** PR #78 owns Android system Back behavior. This PR owns URL serialization, browser/WebView history synchronization, and deep-link dispatch; it does not introduce a second Android Back stack.
