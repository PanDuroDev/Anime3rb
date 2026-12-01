# Anime3rb

A desktop and mobile client for [anime3rb.com](https://anime3rb.com), built with **Tauri 2 + React 19 + TypeScript**.
Scraping follows the approach of [animeiat_cli](https://github.com/PanDuroDev/animeiat_cli), and the player uses the
HackerTube-style control bar from [Anime3rb-Skin](https://github.com/PanDuroDev/Anime3rb-Skin).

**Current release: [v0.3.6](https://github.com/PanDuroDev/Anime3rb/releases/tag/v0.3.6)**

## Features

- **Home** — latest episodes, recently added titles, and a Continue watching row.
- **Search** — full title search against the site's own search component.
- **Browse** — page through the entire catalogue (~500 pages, 20 titles each).
- **Anime page** — poster, genres, synopsis, and every episode.
- **Player** — play/pause, ±10s, mute, quality, fullscreen, picture-in-picture, cinema mode,
  hover previews on the progress bar, auto-hiding controls, and playback-speed controls (0.5×–2×).
  Playback speed is session-only, survives source/quality changes within the current episode,
  and resets to 1× for a new episode or player session.
- **Settings** — choose Light, Dark, or System appearance; the selection is saved alongside other app preferences.
- **Player settings** — a main settings view with dedicated Playback speed and Quality subpages;
  Cinematic light remains directly accessible through its animated toggle.
- **Auto Next** — optionally opens the next catalogue episode when the current video ends; disabled by default and saved locally.
- **Skip / Next** — opening and ending ranges from AniSkip, plus a Next pill with a frame thumbnail.
- **Progress** — resume position is stored locally.

## How it works

Every page on Anime3rb embeds its content as schema.org JSON-LD, so nothing is scraped from brittle HTML:

| Data | Source |
| --- | --- |
| Latest episodes / new titles | `ItemList` on the home page |
| Catalogue pages | `CollectionPage.mainEntity` on `/titles/list?page=N` |
| Search | Livewire `search` component on `/titles/list` |
| Anime + episode list | `TVSeries` node with `episode[]` (15-minute in-memory cache) |
| Home / search / catalogue | Anime3rb, cached for 5 minutes (home/search) or 15 minutes (catalogue pages) |
| Episode still images | Kitsu → AniZip → Nogitsu; fetched only near the viewport and cached by 20/24-episode range |
| Filler classification | AniFillerPedia by AniList ID, compared with FillerLists through AniZip's TVDB mapping; best-effort and cached for 24 hours |
| Series/catalogue posters | Anime3rb image CDN, proxied only when a poster approaches the viewport |
| Player + video sources | `video_url` on the episode page, then `video_sources` on the player page |
| Skip times | AniSkip, after mapping the title to MAL through AniList |

Metadata and player-source requests run in Rust to avoid CORS restrictions. Episode stills are loaded
directly from the external providers' image CDNs. Series/catalogue posters that still come from
Anime3rb are proxied through Rust because its image CDN blocks foreign referers, but their proxy
requests are lazy-loaded and deduplicated. Streams play directly from the signed `video.vid3rb.com` URLs.

Episode artwork is deliberately independent from Anime3rb's image endpoints:

1. [Kitsu](https://hummingbird-me.github.io/api-docs/) supplies per-episode thumbnails.
2. [AniZip](https://api.ani.zip) supplies a cached AniList mapping with TVDB/AniDB episode stills.
3. [Nogitsu](https://nogitsu.com/developers) supplies a range of stills aggregated from providers such as TVDB and TMDB.

The first provider with an exact episode-number match wins. No series-cover fallback is used.
Provider metadata is cached in memory for 24 hours, requests are deduplicated and serialized, and Nogitsu
calls are paced below its published 120-requests-per-minute limit. Anime3rb remains responsible
for its catalogue, episode URLs and playback; its episode pages and player pages are never fetched
to obtain episode artwork. Catalogue calls are also cached in the client: home/search for 5 minutes
and browse/anime details for 15 minutes.

Nogitsu's public API is free for non-commercial use with attribution. Episode artwork rights remain
with their respective source providers and are used only to identify the corresponding episode.
This README provides attribution to Kitsu, AniZip and Nogitsu.

Episode filler labels are best-effort metadata from [AniFillerPedia](https://anifillerpedia.wiki/docs/guide) and [FillerLists](https://fillerlists.com/data). AniFillerPedia episode records include citations and are licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/); use in a commercial product requires a separate agreement. FillerLists data is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The app combines these datasets, with the source names and licence links attributed here in this README, displays a disagreement as **Disputed**, and leaves episodes without a source record unclassified. These labels are informational fan references, not definitive canon rulings.

## Development

### Requirements

- Node.js 22 (the CI workflow uses Node.js 22) and npm.
- Rust stable and the platform prerequisites required by Tauri 2.
- For Android: Android SDK, Android NDK, Java 17, and the Rust Android targets.

Install the locked JavaScript dependencies and run the desktop app:

```bash
npm ci
npm run tauri dev
```

Useful frontend checks:

```bash
npm run typecheck
npm run build
```

`npm run build` runs the TypeScript check before creating the Vite production build.
To create desktop bundles, run:

```bash
npm run tauri build
```

On Windows, the current CI workflow produces x64 NSIS `.exe` and MSI `.msi` installers.
Local updater-enabled bundle builds require `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; these are repository secrets in CI and must not be committed.

### Android development

The Android setup script initializes the generated Tauri Android project and applies the app's
system-bar handling. Add the four targets used by CI, then initialize and run the app:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run android:init
npm run tauri android dev
```

To build per-ABI debug APKs locally:

```bash
npm run tauri android build -- --apk --debug --split-per-abi
```

## Verified platforms and downloads

The latest published release is [v0.3.6](https://github.com/PanDuroDev/Anime3rb/releases/tag/v0.3.6),
published on **2026-11-30**. Its attached assets confirm the following release outputs:

- **Windows x64:** NSIS installer (`Anime3rb_0.3.6_x64-setup.exe`) and MSI installer
  (`Anime3rb_0.3.6_x64_en-US.msi`), with Tauri updater signature sidecar files.
- **Android:** four per-ABI APKs: `app-arm-debug.apk`, `app-arm64-debug.apk`,
  `app-x86-debug.apk`, and `app-x86_64-debug.apk`.

The Android workflow explicitly builds with `--debug`. These APKs are signed with the Android
debug certificate, using the `ANDROID_DEBUG_KEYSTORE` repository secret to keep the CI key
consistent between builds. **They are test/debug packages, not production-signed APKs and not a
Google Play release.** Production Android signing is tracked separately and is not claimed as available.

The current release workflow does not build Linux, macOS, or iOS packages. Those platforms are not
claimed as supported release targets by this project documentation.

GitHub Actions workflow artifacts are retained for **30 days**. When a release is published, its
installer/APK files and `latest.json` are also attached to the GitHub Release.

### Building and publishing a release

The **Build Anime3rb** workflow can be started from **Actions → Build Anime3rb → Run workflow**:

- Leave `version` empty to build without creating a release.
- Enter a higher semantic version such as `0.3.7` to update the version metadata, commit it to
  `main`, create the matching `v*` tag, and publish a GitHub Release after both platform
  builds succeed.
- `notes` supplies the GitHub Release notes.

Pull requests targeting `main` trigger a validation build when opened, synchronized, or reopened.
For push events on `main`, the workflow is path-filtered to configured build inputs; pushed
`v*` tags also trigger it. A documentation-only push to `main` does not match that path filter.
Maintainers can alternatively start a release by commenting `/release 0.3.7`,
`/release patch`, `/release minor`, or `/release major` on an issue.

## Updates

Windows desktop builds use the signed Tauri updater manifest (`latest.json`) attached to the
latest GitHub Release. The updater verifies signatures using the public key in
`src-tauri/tauri.conf.json`; the matching private key and password are stored in the
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repository secrets.

Android does not use the Tauri in-place updater. The app checks the latest release version and opens
the matching APK for Android's package installer; installation is completed through the Android
system UI. The current APKs remain debug-signed, as described above.

## Notes

- Personal, unofficial project. Not affiliated with Anime3rb or HackerTube.
- No downloading and no paywall bypass: the app only exposes the same sources the site offers.
- Skip times are community-contributed, so some episodes have none.
