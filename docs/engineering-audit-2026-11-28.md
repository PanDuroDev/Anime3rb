# Anime3rb Codebase Audit

**Reviewed:** 2026-11-28  
**Base:** `main` at `9cb5a41f5c6143c33534f6b2f3aefc36c8029cec`  
**Scope:** React/TypeScript UI, Tauri commands, Rust scraping/player capture, updater, CI and test setup.

This is a static code review. No application code was changed and no runtime or device tests were performed as part of this audit. Findings are ordered by practical impact.

## Findings

### P1 — Player keyboard shortcuts intercept controls outside the player

**Location:** `src/components/Player.tsx:468-488`

The player registers its shortcuts on `window`, and only ignores `INPUT`, `TEXTAREA` and `SELECT`. A focused button elsewhere in the app is not excluded. Pressing Space while the Back, Previous, Next, or another button is focused can call `preventDefault()` and toggle playback instead of activating that button. Arrow keys can also seek while the user is interacting with unrelated page controls.

The effect has no dependency array, so it removes and re-adds the global listener after every render.

**Recommendation:** Scope shortcuts to an active/focused player, or at minimum ignore buttons, links, content-editable elements and other interactive targets. Register the listener once with stable callbacks.

### P1 — Skip metadata can be requested repeatedly, including with a zero duration

**Locations:** `src/components/Player.tsx:209-219`; `src-tauri/src/skips.rs:16-49, 53-64`

The effect calls `fetchSkips` as soon as episode data exists, even while `duration` is still `0`. It then runs again when the video metadata provides the real duration. Its dependency on the whole `data` object also means a metadata-only update (for example, filling poster/thumbnail fields) can trigger another lookup.

Each lookup first queries AniList, then may try up to three AniSkip duration probes sequentially. Both helper functions create a fresh `reqwest::Client` for each request. This adds avoidable network traffic and startup latency.

**Recommendation:** Do not request skip data until duration is valid; depend on stable episode identifiers rather than the full data object; reuse HTTP clients and cache the AniList mapping/skip result by anime and episode.

### P1 — Main-branch CI path filters omit application source files

**Location:** `.github/workflows/build.yml:6-17`

The `push` trigger watches package manifests, Tauri manifests/config, scripts and the workflow itself, but not `src/**`, `src-tauri/src/**`, `src-tauri/android/**`, `src/styles.css` (covered by `src/**`), or other frontend entry/config files such as `index.html` and `vite.config.ts`.

Pull-request builds still run, but a source-only commit pushed to `main` does not trigger this build workflow. That leaves no post-merge main-branch build for ordinary UI or Rust logic changes.

**Recommendation:** Add the application source and build configuration paths, or remove the restrictive `paths` filter if every main push should be validated.

### P2 — Rust tests depend on live third-party services

**Locations:** `src-tauri/src/scrape.rs:1936-1957`; `src-tauri/src/skips.rs:101-106`

The tests named as unit tests call the live Anime3rb site, AniList and AniSkip. They can fail because of network outages, rate limits, content changes or upstream test data changes, even when local parsing logic is correct. The current build workflow also does not run `cargo test`, and `package.json` has no frontend test or lint script.

**Recommendation:** Keep parsing and transformation tests fixture-based and deterministic. Move live-provider checks into a separate opt-in integration suite, and add explicit test/lint jobs to CI.

### P2 — The shared scraper helper creates a new HTTP client for every request

**Location:** `src-tauri/src/scrape.rs:1056-1076`

`get()` builds a new `reqwest::Client` on each call. The client therefore cannot reuse its connection pool across the home, catalog, title and player-page requests.

**Recommendation:** Reuse a configured client through `OnceLock` or managed application state. Keep per-request headers configurable where needed.

### P2 — Home loading fetches catalog pages sequentially and silently drops failures

**Location:** `src-tauri/src/scrape.rs:1159-1180`

The home command fetches catalog pages 1, 2 and 3 in a sequential loop. Each call waits for the previous one. Errors are converted to empty lists with `unwrap_or_default()`, so a partial response can look like a complete but shorter home feed.

**Recommendation:** Fetch the independent pages with bounded concurrency, preserve successful partial results, and expose/log partial failures so they can be diagnosed.

### P2 — Anime and episode commands do not validate the incoming page URL

**Locations:** `src-tauri/src/scrape.rs:1374-1380, 1427-1434`

Other URL-consuming commands explicitly validate HTTPS and an allowed host, but `anime()` and `episode()` pass their input directly to the generic `get()` helper. The current UI normally supplies Anime3rb URLs, so this is primarily a trust-boundary hardening gap rather than proof of an exploitable remote vulnerability.

**Recommendation:** Validate the exact Anime3rb host, HTTPS scheme and expected `/titles/` or `/episode/` path before issuing requests. Validate the extracted player URL against its expected host before opening a capture WebView.

### P2 — Image proxy buffers the entire response without a size limit

**Location:** `src-tauri/src/scrape.rs:1231-1263`

The image command checks the host and MIME type, then reads the complete response into memory and base64-encodes it. There is no maximum response size. A very large image response can cause unnecessary memory use in the desktop/mobile process.

**Recommendation:** Enforce a reasonable content-length and streamed-byte limit before encoding.

### P2 — Android updater always prefers the arm64 APK

**Location:** `src/lib/update.ts:65-82`

The Android build emits split-per-ABI APKs, but the updater always selects the first asset matching `arm64.*.apk`, then falls back to any APK. It does not check the current device ABI. Devices that cannot install arm64 APKs may be offered an incompatible package.

**Recommendation:** Select an APK using the device's supported ABIs, or provide an explicit compatible-APK choice with a safe fallback.

### P3 — Core modules have grown into large mixed-responsibility files

**Approximate current sizes:** `src/App.tsx` 1,012 lines; `src/components/Player.tsx` 933 lines; `src/styles.css` 1,957 lines; `src-tauri/src/scrape.rs` 2,288 lines.

The Rust scraper currently combines Anime3rb page parsing, filler metadata, multiple artwork providers, image proxying, player-source capture and tests. The React app combines routing, page views and shared card/rail components, while all component styles live in one stylesheet.

**Recommendation:** Refactor gradually by feature, not as one large rewrite:
- Rust: separate Anime3rb scraping, player capture, artwork providers, filler metadata and shared HTTP/models.
- React: move Home, Search, Browse, Anime and Watch views into page modules; keep Player state/hooks separate from its control markup.
- CSS: split feature styles by component/page while retaining shared design tokens.

### P3 — Content Security Policy is disabled

**Location:** `src-tauri/tauri.conf.json:19-21`

The Tauri configuration sets `security.csp` to `null`. This leaves the local application WebView without an explicit content security policy.

**Recommendation:** Define a tested CSP that permits only the app's required IPC, GitHub update API, image/data URLs and HTTPS media sources. Avoid blindly applying a restrictive policy before listing the actual video/CDN hosts.

## Suggested implementation order

1. Fix the player keyboard event scope.
2. Prevent duplicate/zero-duration skip requests and reuse the HTTP clients.
3. Correct main-branch CI path coverage and add deterministic test jobs.
4. Add URL validation and image response size limits.
5. Fix Android APK ABI selection.
6. Split the large modules incrementally, with tests around each extracted boundary.

## Review limits

This review identifies issues from the current source and workflow configuration. It does not claim a runtime reproduction of every finding, a security penetration test, a dependency vulnerability scan or a device compatibility test.