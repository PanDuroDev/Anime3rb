<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="" width="112">
</p>

<h1 align="center">Kurogane</h1>

<p align="center">
  Anime, movies, series and music in one app, for Windows, Linux and Android.
</p>

<p align="center">
  <a href="https://github.com/PanDuroDev/Kurogane/releases/latest"><img src="https://img.shields.io/github/v/release/PanDuroDev/Kurogane?label=latest" alt="Latest release"></a>
  <a href="https://github.com/PanDuroDev/Kurogane/releases">All releases</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="LICENSE.md">License</a>
</p>

An unofficial client for [anime3rb.com](https://anime3rb.com) and five more providers, built with
**Tauri 2, React 19 and TypeScript** and a Rust backend. The interface is in English and styled
after macOS and iOS.

The app was called Anime3rb up to version 0.9.1. See [Moving from Anime3rb](#moving-from-anime3rb).

- **Watch** from six providers, with search across all of them at once.
- **Download** episodes, movies and songs, and play them without a connection.
- **Listen** to full songs, radio and anime themes, with synced lyrics.
- **Keep it yours**: local profiles, history and lists stay on your device, with no account to create online. Syncing through your own Google Drive is optional.

## Download

Get the files from the [latest release](https://github.com/PanDuroDev/Kurogane/releases/latest):

| Platform | Files |
| --- | --- |
| Windows x64 | `Kurogane_<version>_x64-setup.exe` (NSIS installer) and `Kurogane_<version>_x64_en-US.msi`, each with an updater `.sig` file |
| Android | Release-signed APKs, one per ABI: `Kurogane_<version>_arm64-v8a.apk`, `Kurogane_<version>_armeabi-v7a.apk`, `Kurogane_<version>_x86_64.apk` and `Kurogane_<version>_x86.apk` |
| Linux x64 | `Kurogane_<version>_amd64.AppImage`, `Kurogane_<version>_amd64.deb` and `Kurogane-<version>-1.x86_64.rpm`, with updater `.sig` files |
| macOS 11+ | `Kurogane_<version>_universal.dmg` (Apple silicon and Intel). Last shipped in [v0.8.1](https://github.com/PanDuroDev/Kurogane/releases/tag/v0.8.1) |
| iOS / iPadOS 15+ | `Kurogane_<version>_unsigned.ipa`, for sideloading. Last shipped in [v0.8.1](https://github.com/PanDuroDev/Kurogane/releases/tag/v0.8.1) |

macOS and iOS builds are paused, so newer releases have no files for them.

Most phones need the `arm64-v8a` APK. (Up to v0.9.1 the names had no version, such as `app-arm64-v8a-release.apk`.) Release APKs are signed with the project's
production key, so a new APK installs over the previous one. The APKs are distributed on GitHub
only, not on Google Play.

**macOS:** the app is ad-hoc signed but not notarized (there is no Apple developer account), so
the first launch needs **right-click → Open**, or `xattr -dr com.apple.quarantine /Applications/Kurogane.app`.

**Linux:** the AppImage runs on most distributions and carries its own GStreamer for video. The
`.deb` depends on the distribution's GStreamer plugins.

**iOS and iPadOS:** the IPA is unsigned. Install it with a sideloading app such as AltStore or
Sideloadly, which signs it with your own Apple ID. A free Apple ID needs the app re-signed every
7 days.

### Moving from Anime3rb

- **Windows and Linux:** the update replaces the old app and takes its data over. Pin Kurogane to the
  taskbar again if the old app was pinned.
- **Android:** Kurogane is a new app to the system, so it installs beside the old one and starts empty.
  Export a backup in the old app's Settings, import it in Kurogane, then remove the old app. A backup
  holds one profile's history, lists and settings. Downloads have to be made again.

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
- Opens with what it showed last time, then swaps in the provider's new answer.

### Browse, Search and Schedule
- **Browse** the chosen provider's catalogue by genre or type, sorted where the provider allows it.
- **Search** suggests titles with posters as you type, and looks in every provider at once. The same
  title from several providers is one result, with a button for each. Settings can leave a provider out.
- Arabic searches ignore diacritics and match different hamza and ta-marbuta spellings.
- **Schedule** lists upcoming episodes for the titles in your Watchlist.
- **Pull to refresh**: pull any page with content down from its top to load it again, with a finger, the mouse,
  or a wheel or trackpad. Music keeps playing.

### Anime page
- A Spotlight-style header with the cover, genres, synopsis, Play, Watchlist and Favorites.
- Year, season, studio, status and score from Kitsu.
- An episode grid with search, pagination, episode stills, the time left, watched markers and filler labels.
- Right-click an episode (long-press on phones) to play it, mark it as watched or unwatched, or download it where
  the provider allows it.
- The title's openings and endings, and related anime.

### Player
- HLS and MP4 playback, with several servers and qualities per episode, including Auto quality.
- Subtitle and audio track selection, and a transcript panel when the source provides one.
- Playback speed from 0.5× to 2×, theater mode (desktop), fullscreen and picture-in-picture.
- **Skip opening / ending** using AniSkip times, optionally automatic, plus a **Next** pill with a
  frame thumbnail.
- **Auto Next** (off by default) moves to the next episode when one ends.
- **Cinematic light**: a glow from the video around the player.
- **Sleep mode** (off by default) dims the video and slowly lowers its volume. After a few episodes it asks if you
  are still awake, and without an answer it stops and closes the app.
- Hover previews on the seek bar, and an app-styled right-click menu on the video.
- Each episode resumes where you left it.
- Keyboard shortcuts:

  | Key | Action |
  | --- | --- |
  | `Space` or `K` | Play or pause |
  | `←` / `→` | Back or forward 5 seconds |
  | `↑` / `↓` | Volume up or down 5% |
  | `M` | Mute |
  | `Shift` + `N` | Next episode |
  | `F` | Full screen |

- On phones: a tap shows or hides the controls, a double tap jumps 10 seconds, and a swipe on the right
  half changes the volume. The controls can be locked.

### Downloads
- Download an episode or movie from the watch page, or from the menu of a Home card that opens the
  video, in the qualities its provider offers. Anime3rb, TopCinema, Akwam, ArabSeed, Ahwak TV and Qissat
  Eshq have downloads; CNo, YouTube and Dailymotion don't, because they only offer their own players.
- Songs can be kept with their cover and lyrics where the source allows it. YouTube songs can't.
- The **Downloads** page lists both, and plays them without a connection.
- Anime3rb may ask you to pass its check in a window first. On Android, keep the app open while an
  episode from another provider downloads. Episode downloads are not available on iOS.

### Music
- **Listen Now**: top songs, this season's anime openings and endings, and live radio.
- **Search** YouTube, anime themes, Audius and radio together, or one at a time.
- **Library**: liked songs, recently played, and your own music files.
- A mini player and a full Now Playing view with a queue, shuffle and repeat.
- **Studio sound** (on by default): a light room echo that rings on after a pause, a skip or a stop, where the
  source shares its sound. Music also fades when it starts and stops.
- **Outside the app** (Android): songs go on after you leave the app, with Android's media controls. A YouTube
  song can too once the app has fetched it, though YouTube refuses some. A switch in Settings shows the
  island with the lyrics over other apps.
- **Synced lyrics**, filled in word by word for songs that have word timing. The timing can be adjusted for each song.
- **Dynamic Island** (desktop): while the app is in the background, a small pill at the top of the
  screen shows the song and the line being sung.

### Keyboard (Android)
- The app has its own keyboard, drawn after the iPhone's, with numbers, symbols, emoji and a clipboard.
- **Suggestions** finish the word being typed and offer the next one, in all 12 languages, from common words, the titles
  in your lists and the words typed since the app was opened. What is typed is never saved, and passwords and addresses
  are left out.
- **Auto-correction** repairs clear slips when a word is finished. Delete right after it brings the word back, and the
  list over the globe has a switch for it.
- **Emoji search** works in the language of the keys and in English.
- **12 languages**: English, Arabic, Persian, Urdu, Turkish, French, Spanish, German, Italian, Portuguese,
  Indonesian and Russian. The globe switches between the last two used. Holding it opens the whole list, which can
  also open the phone's own keyboard for any other language.
- **Typing by voice** uses the phone's own speech service, which may send the sound to its maker's servers. The app
  asks for the microphone the first time.
- What you copy is kept in memory until the app closes, and password fields are left out. Pinned texts are saved on the
  device with your profile. Android shares only the last copied text, so what is pinned in the phone's own keyboard
  cannot be listed.
- Fields inside embedded players still use the phone's keyboard.

### Profiles, library and data
- Up to 8 **local profiles** on the *Who's watching?* screen, each with its own avatar, history,
  Watchlist, Favorites and settings. Only a name is needed. An email and a password are optional; the
  password is stored as a salted PBKDF2 hash and asked for each time the app starts, unless you choose to
  stay signed in on that device. Everything stays on the device unless you turn on the sync: there is no server account.
  Deleting a profile deletes its downloads and music files too.
- **Recovery code**: shown once when a password is set. It sets a new password if you forget yours. Without
  it, the profile can only be deleted.
- **Guest**: what you watched, saved and downloaded before making a profile can move into it.
- **Sync with Google** (optional, Windows, macOS, Linux and Android): keeps a profile's history, Watchlist,
  Favorites, liked songs and settings the same on your devices, through one file in your own Google Drive.
  - The file is in a hidden folder that only Kurogane can open. The app can't see your other files, and
    there is no server of ours in between.
  - It syncs after the app starts, every few minutes in use, and when you leave the app. Removing something on one
    device removes it on the others.
  - Downloads, the profile's password and picture, the volume, the appearance and pinned keyboard texts stay on the device.
  - Disconnect, or delete the copy in Drive, in Account settings. Your devices keep their data.
  - Android needs Google Play services.
  - What is kept and how to delete it: [privacy policy](https://pandurodev.github.io/kurogane-web/privacy.html).
- Progress, lists and settings are on disk at once, so a power cut doesn't lose them. On Android they are
  kept out of the Google account's backup.
- **Watch history**, **Watchlist** and **Favorites** screens.
- **Backup**: export the active profile's history, Watchlist, Favorites, liked songs, pinned
  keyboard texts and settings to a JSON file, and import it again by merging or replacing.
- **Settings**: Light, Dark or System appearance, playback options, a filter that hides adult
  content, a desktop window halo (off by default), and update checks.

### Desktop
- A frameless window with macOS-style traffic-light buttons, draggable from the top bar and sidebar.
- Right-click a card (long-press on phones) for Favorites, Watchlist and, where it opens a video, Download.
- A `kurogane://` deep link scheme on desktop and Android.
- A custom Windows installer and uninstaller UI.

## Data sources

The app shows what its providers offer for free and does not bypass any paywall. Episodes are
downloaded only in the free qualities a provider offers, and servers that encrypt their video are left out.

### Providers

| Provider | Content | Playback |
| --- | --- | --- |
| Anime3rb | Anime | App player |
| CNo | Movies and series | Embedded players |
| TopCinema | Movies and series | App player where the server allows it, otherwise its embedded player |
| Akwam | Movies and series | App player |
| ArabSeed | Movies and series | App player |
| Ahwak TV | Series, movies and anime | App player where the server allows it, otherwise its embedded player |
| Qissat Eshq | Turkish series and movies in their own sound, with Arabic subtitles | App player where the server allows it, otherwise its embedded player |
| YouTube | Turkish, Syrian, Lebanese and Egyptian series from their official channels | YouTube's own player, or the app's controls over it (a switch in Settings) |
| Dailymotion | Turkish and Egyptian series from their own channels | Dailymotion's page, showing only the video: in the player on Windows, in a window of its own elsewhere. Its controls or the app's (the same switch) |

Setting `ANIME3RB_ENABLE_<CNO|TOPCINEMA|AKWAM|ARABSEED|WYN|QESSET|YOUTUBE|DAILYMOTION>_PROVIDER=0` hides one (`WYN` is Ahwak TV, `QESSET` is Qissat Eshq).

Adding a provider takes one Rust module in `src-tauri/src/providers/` (website providers build
on `site.rs`), one line in `OPTIONAL_PROVIDERS` and one entry in
`src/lib/provider-definitions.ts`.

### Where the data comes from

| Data | Source |
| --- | --- |
| Home, catalogue, genres, types and sorting | Anime3rb pages and its Livewire catalogue component |
| Anime and episode lists | Anime3rb schema.org JSON-LD (`TVSeries`, `ItemList`) |
| Video sources | Anime3rb episode and player pages; streams play from the signed `video.vid3rb.com` URLs |
| Year, season, studio, status, score, synopsis, poster and banner | [Kitsu](https://kitsu.io) |
| Episode stills | Kitsu, then [AniZip](https://api.ani.zip), then [Nogitsu](https://nogitsu.com/developers), whichever first matches the episode number |
| Skip times | [AniSkip](https://api.aniskip.com), after mapping the title to MAL through [AniList](https://anilist.co) |
| Filler labels | [AniFillerPedia](https://anifillerpedia.wiki/docs/guide) and [FillerLists](https://fillerlists.com/data) through AniZip's TVDB mapping |
| Music | YouTube through [youtube.js](https://github.com/LuanRT/YouTube.js), [yt-dlp](https://github.com/yt-dlp/yt-dlp) and the YouTube Data API, [AnimeThemes](https://animethemes.moe), [Audius](https://audius.co) and [Radio Browser](https://www.radio-browser.info) |
| Lyrics | [LRCLIB](https://lrclib.net) and other lyrics services |

- **Network:** requests to Anime3rb and the metadata providers run in Rust, which avoids CORS
  limits. Posters are proxied through Rust too, because image CDNs such as Anime3rb's reject foreign
  referers; they load only when they come near the viewport.
- **Caching:** catalogue responses are cached for 5 minutes (home, search) or 15 minutes (browse,
  anime details). Provider metadata is cached for 24 hours.
- **Kept on the device** between starts, in the app's cache folder, with what was used longest ago removed first:
  - Posters and music covers, for up to 30 days: 96 MB on computers, 48 MB on phones.
  - Home's last answers, for up to 14 days. They are shown while the provider answers, or if it doesn't.
  - Kitsu metadata and episode pictures, for 24 hours.
  - Only what a provider shows to everyone: no searches, history or profile data.
- **YouTube:** each tool has its own job, and they never work on the same thing at once.
  - youtube.js gets the lists: search and charts. There is no daily limit shared by everyone.
  - yt-dlp gets the sound of the next song before its turn, of songs YouTube's own player refuses, and on
    phones of songs played with the app off the screen. With Studio sound on, it also gets songs that started in
    YouTube's own player, except with Data Saver on. It also gets the lists when youtube.js fails.
  - The Data API comes last, for lists only. A tool that fails at a job is left out of it for five minutes.
- **yt-dlp** on computers isn't in the installer. The first time it is needed, the app downloads its official
  release from GitHub (24 MB on Windows, 41 MB on Linux), checks its SHA-256, and keeps it up to date. On
  Android it comes with the app, in a Python packed by [Chaquopy](https://chaquo.com/chaquopy/), and newer
  releases are downloaded the same way (3 MB).
- **Rate limits:** Nogitsu calls stay under its published limit of 120 requests per minute.
- **Interface language:** Anime3rb publishes Arabic genre names and episode titles, and the app
  maps them to English before display.

**Attribution and licences**
- Nogitsu's public API is free for non-commercial use with attribution. Episode artwork belongs to
  its source providers.
- AniFillerPedia data is licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- The keyboard's words come from [FrequencyWords](https://github.com/hermitdave/FrequencyWords)
  ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)) and [Tatoeba](https://tatoeba.org)
  ([CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/)), and the lists made from them in
  `src/lib/keyboard-data` are under CC BY-SA 4.0. Emoji names come from Unicode CLDR
  ([Unicode License](https://www.unicode.org/license.txt)).
- The keyboard's fonts, [Inter](https://rsms.me/inter/) and [Vazirmatn](https://github.com/rastikerdar/vazirmatn), are
  under the [SIL Open Font License 1.1](https://openfontlicense.org).
- FillerLists data is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- When the two filler sources disagree, the episode is labelled **Disputed**. Filler labels are fan
  references, not canon rulings.

## Development

### Requirements
- Node.js 22 and npm.
- Rust stable (edition 2024) with the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/).
- For Android: Android SDK and NDK, Java 17, Python 3.11, and the Rust Android targets.

### Run

```bash
npm ci
npm run tauri dev
```

YouTube music works without a key. With a YouTube Data API key in `YOUTUBE_API_KEY`, the Data API is there as the last resort.

Sync with Google needs the desktop client's secret in `GOOGLE_CLIENT_SECRET` on computers; without it, the app does not offer it. On Android, Google only answers builds signed with the release key.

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

- **Releasing:** a maintainer comments on [issue #15](https://github.com/PanDuroDev/Kurogane/issues/15):

  ```
  /release 1.2.3
  Release notes…
  ```

  `/release patch`, `/release minor` and `/release major` also work. The **Release command**
  workflow bumps the version files, tags `v<version>`, builds Windows, Android and Linux, and publishes the
  GitHub Release with `latest.json`. A release can also be started from **Actions → Build Kurogane
  → Run workflow** by entering a version.
- **macOS and iOS** builds run only when the repository variable `BUILD_APPLE` is `true`.
- **Pull requests** to `main` run the frontend and regression checks and build the same platforms.
- **Scheduled checks:** a daily live-provider smoke test confirms that the scrapers still work
  against the real sites.
- **Windows, macOS and Linux updates** use the signed Tauri updater manifest (`latest.json`) from the latest release.
  The public key is in `src-tauri/tauri.conf.json`.
- **Android updates:** the app checks the latest release and opens the matching APK in Android's
  package installer, where you confirm the update.
- **iOS updates:** the app checks the latest release and opens the new IPA for your sideloading app.

## License

Copyright © 2026 PanDuroDev. The source is public, but this is not open source. It is under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md):

- You may use, change and share the app for personal and other noncommercial purposes.
- You may not sell it or use it commercially.
- Anyone you give a copy to, changed or not, must also get the license and its copyright notice.

This summary does not replace the license. The license covers the app's own code. Third-party libraries,
artwork, data and videos stay under their owners' terms.

## Notes

- A personal, unofficial project, not affiliated with Anime3rb or any other provider.
- Skip times are community-contributed, so some episodes have none.
