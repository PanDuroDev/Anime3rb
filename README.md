# Anime3rb

An unofficial desktop and Android client for [anime3rb.com](https://anime3rb.com), built with
**Tauri 2, React 19 and TypeScript**, with a Rust backend for scraping and metadata. The
interface is English only and styled after macOS and iOS.

**Current release: [v0.7.7](https://github.com/PanDuroDev/Anime3rb/releases/latest)** ·
[All releases](https://github.com/PanDuroDev/Anime3rb/releases) · [Changelog](CHANGELOG.md)

## Download

Every release ships these files:

| Platform | Files |
| --- | --- |
| Windows x64 | `Anime3rb_<version>_x64-setup.exe` (NSIS installer) and `Anime3rb_<version>_x64_en-US.msi`, each with an updater `.sig` file |
| Android | Release-signed APKs, one per ABI: `app-arm64-v8a-release.apk`, `app-armeabi-v7a-release.apk`, `app-x86_64-release.apk` and `app-x86-release.apk` |
| macOS 11+ | `Anime3rb_<version>_universal.dmg` (Apple silicon and Intel) and the updater bundle `Anime3rb_<version>_universal.app.tar.gz` with its `.sig` |
| Linux x64 | `Anime3rb_<version>_amd64.AppImage`, `Anime3rb_<version>_amd64.deb` and `Anime3rb-<version>-1.x86_64.rpm`, with updater `.sig` files |
| iOS / iPadOS 15+ | `Anime3rb_<version>_unsigned.ipa`, for sideloading |

Most phones need `app-arm64-v8a-release.apk`. Release APKs are signed with the project's
production key, so a new APK installs over the previous one. The APKs are distributed on GitHub
only, not on Google Play.

**macOS:** the app is ad-hoc signed but not notarized (there is no Apple developer account), so
the first launch needs **right-click → Open**, or `xattr -dr com.apple.quarantine /Applications/Anime3rb.app`.

**Linux:** the AppImage runs on most distributions and carries its own GStreamer for video. The
`.deb` depends on the distribution's GStreamer plugins.

**iOS and iPadOS:** the IPA is unsigned. Install it with a sideloading app such as AltStore or
Sideloadly, which signs it with your own Apple ID. A free Apple ID needs the app re-signed every
7 days.

## Features

### Home
- **Spotlight**: a featured title that changes daily, with wide artwork, year, status, score,
  synopsis, **Watch now** and **Add to Watchlist**.
- **Continue watching**: one card per anime, resuming the latest episode you watched.
- **Shelves**: Latest episodes, Recently added, Top rated, New releases, Movies and genre collections
  (Action, Romance, Comedy, Fantasy, Adventure, Sci-Fi).
- **Personal shelves**: Your Watchlist, Your Favorites and *Because you watched…*, which suggests
  more from the genre of the last title you watched.
- Genre and Movies shelves have **See all**, which opens Browse with that filter.

### Browse, Search and Schedule
- **Browse** the whole catalogue by genre or type (TV, Movie, OVA, ONA, Special…), sorted by date
  added, release date or rating, ascending or descending.
- **Search** uses the site's own search.
- **Schedule** lists upcoming episodes for the titles in your Watchlist.

### Anime page
- A Spotlight-style header with the cover, genres, synopsis, Play, Watchlist and Favorites.
- Year, season, studio, status and score from Kitsu.
- An episode grid with search, pagination, episode stills, watched markers and filler labels.
- Related anime.

### Player
- HLS and MP4 playback (hls.js), with several servers and qualities per episode, including Auto quality.
- Subtitle and audio track selection, and a transcript panel when the source provides one.
- Playback speed from 0.5× to 2×, theater mode (desktop), fullscreen and picture-in-picture.
- **Skip opening / ending** using AniSkip times, optionally automatic, plus a **Next** pill with a
  frame thumbnail.
- **Auto Next** (off by default) moves to the next episode when one ends.
- **Cinematic light**: a glow from the video around the player.
- Hover previews on the seek bar, and an app-styled right-click menu on the video.
- Each episode resumes where you left it.
- Keyboard shortcuts: `Space`/`K` to play or pause, `←`/`→` to seek 5 s, `M` to mute,
  `F` for fullscreen, and `Esc` to close the settings menu. The on-screen buttons skip 10 s.
- Phone layout with compact controls, a control lock, and a first tap that only reveals hidden controls.

### Profiles, library and data
- Up to 8 **local profiles** on the *Who's watching?* screen, each with its own avatar, history,
  Watchlist, Favorites and settings. A profile can have an optional password, stored as a salted
  PBKDF2 hash and asked for each time the app starts. Everything stays on the device: there is no server account.
- **Watch history**, **Watchlist** and **Favorites** screens.
- **Backup**: export the active profile's history, Watchlist, Favorites and settings to a JSON
  file, and import it again by merging or replacing.
- **Settings**: Light, Dark or System appearance, playback options, a filter that hides adult
  content, a desktop window halo (off by default), and update checks.

### Desktop
- A frameless window with macOS-style traffic-light buttons, draggable from the top bar and sidebar.
- Right-click or long-press an anime card to add it to Favorites or the Watchlist.
- An `anime3rb://` deep link scheme on desktop and Android.
- A custom Windows installer and uninstaller UI.

## Data sources

The app shows only what Anime3rb itself offers. It does not bypass any paywall: episodes are downloaded
for offline only in the free qualities a provider offers, and servers that encrypt their video are left out.

| Data | Source |
| --- | --- |
| Home, catalogue, genres, types and sorting | Anime3rb pages and its Livewire catalogue component |
| Anime and episode lists | Anime3rb schema.org JSON-LD (`TVSeries`, `ItemList`) |
| Video sources | Anime3rb episode and player pages; streams play from the signed `video.vid3rb.com` URLs |
| Year, season, studio, status, score, synopsis, poster and banner | [Kitsu](https://kitsu.io) |
| Episode stills | Kitsu, then [AniZip](https://api.ani.zip), then [Nogitsu](https://nogitsu.com/developers), whichever first matches the episode number |
| Skip times | [AniSkip](https://api.aniskip.com), after mapping the title to MAL through [AniList](https://anilist.co) |
| Filler labels | [AniFillerPedia](https://anifillerpedia.wiki/docs/guide) and [FillerLists](https://fillerlists.com/data) through AniZip's TVDB mapping |

- **Network:** requests to Anime3rb and the metadata providers run in Rust, which avoids CORS
  limits. Anime3rb posters are proxied through Rust because its image CDN rejects foreign referers;
  posters load only when they come near the viewport.
- **Caching:** catalogue responses are cached for 5 minutes (home, search) or 15 minutes (browse,
  anime details). Provider metadata is cached for 24 hours.
- **Rate limits:** Nogitsu calls stay under its published limit of 120 requests per minute.
- **Interface language:** Anime3rb publishes Arabic genre names and episode titles, and the app
  maps them to English before display.

**Attribution and licences**
- Nogitsu's public API is free for non-commercial use with attribution. Episode artwork belongs to
  its source providers.
- AniFillerPedia data is licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- FillerLists data is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- When the two filler sources disagree, the episode is labelled **Disputed**. Filler labels are fan
  references, not canon rulings.

**More providers.** CNo, TopCinema, Akwam, ArabSeed and Ahwak TV ship next to Anime3rb on
every platform. Akwam and ArabSeed serve their own video files, so they play in the app's player;
TopCinema and Ahwak TV servers are unpacked to their video where possible. Setting
`ANIME3RB_ENABLE_<CNO|TOPCINEMA|AKWAM|ARABSEED|WYN>_PROVIDER=0` hides one.

Adding a provider takes one Rust module in `src-tauri/src/providers/` (website providers build
on `site.rs`), one line in `OPTIONAL_PROVIDERS` and one entry in
`src/lib/provider-definitions.ts`.

## Development

### Requirements
- Node.js 22 and npm.
- Rust stable (edition 2024) with the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/).
- For Android: Android SDK and NDK, Java 17, and the Rust Android targets.

### Run

```bash
npm ci
npm run tauri dev
```

The app is single-instance, so close an installed copy before starting the dev build.

### Checks

```bash
npm run typecheck        # TypeScript
npm run test:components  # Vitest component and unit tests, plus the window-controls layout contract
npm run build            # type check and Vite production build
cd src-tauri && cargo test --no-default-features
```

CI also runs focused regression scripts such as `test:player-design-isolation`,
`test:quality-sources`, `test:continue-watching` and `test:deep-links`; see `package.json` for
the full list. WebdriverIO end-to-end tests run with `npm run test:e2e:setup` followed by
`npm run test:e2e`. More notes are in [`docs/testing`](docs/testing).

### Build

```bash
npm run tauri build
```

Updater-enabled bundles need `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
In CI these are repository secrets. Never commit them.

### Android

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run android:init
npm run tauri android dev
```

- `npm run android:init` creates the Tauri Android project and applies the app's system-bar handling.
- Local and pull-request builds are debug-signed.
- Production signing is described in
  [`docs/android-production-signing.md`](docs/android-production-signing.md).

## Releases and updates

- **Releasing:** a maintainer comments on [issue #15](https://github.com/PanDuroDev/Anime3rb/issues/15):

  ```
  /release 0.7.7
  Release notes…
  ```

  `/release patch`, `/release minor` and `/release major` also work. The **Release command**
  workflow bumps the version files, tags `v<version>`, builds Windows, Android, macOS, Linux and iOS, and publishes the
  GitHub Release with `latest.json`. A release can also be started from **Actions → Build Anime3rb
  → Run workflow** by entering a version.
- **Pull requests** to `main` run the frontend and regression checks and build every platform. A failed
  iOS build does not hold back a release of the other platforms.
- **Scheduled checks:** a daily live-provider smoke test confirms that the scrapers still work
  against the real sites.
- **Windows, macOS and Linux updates** use the signed Tauri updater manifest (`latest.json`) from the latest release.
  The public key is in `src-tauri/tauri.conf.json`.
- **Android updates:** the app checks the latest release and opens the matching APK in Android's
  package installer, where you confirm the update.
- **iOS updates:** the app checks the latest release and opens the new IPA for your sideloading app.

## Notes

- A personal, unofficial project, not affiliated with Anime3rb.
- Skip times are community-contributed, so some episodes have none.
