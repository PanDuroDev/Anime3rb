# Browser-mode end-to-end tests

Anime3rb uses the official WebdriverIO Tauri service in browser mode for its deterministic cross-screen smoke journey. The real React application and Vite frontend run in Chrome; Tauri IPC commands are intercepted at the window.__TAURI_INTERNALS__.invoke() boundary and answered with local fixtures.

This is renderer-level E2E coverage. It does not launch a Tauri binary, exercise Rust commands, validate the operating-system WebView, or represent Windows/Android device coverage. Native Tauri coverage must be added separately with a supported native WebDriver runner before making that claim.

## Run locally

Requirements: Node.js 22 (the repository CI runtime) and Google Chrome.

    npm ci
    npm run test:e2e:setup
    npm run test:e2e

The test-runner packages are pinned to WebdriverIO 9.33.1 and Tauri service 1.4.0, and are installed separately from the application's locked runtime/build dependencies. The setup script pins the WebdriverIO CLI, Mocha adapter, reporter, and Tauri service versions and does not modify package.json or package-lock.json.

## Covered journey

The single deterministic journey verifies:

1. The app boots and renders the Home catalog.
2. Search returns a controlled failure, displays the failed state, then recovers after Retry.
3. A search result opens the Anime details screen.
4. Selecting an episode opens Watch and loads the mocked episode source into the player UI.
5. The Watch Back action returns to Anime details.
6. Browse loads its first page and can open an anime result.

The test also asserts the command arguments sent through IPC. Fixtures live in e2e/fixtures.mjs; the suite never scrapes Anime3rb/Vid3rb, downloads a production stream, or relies on external catalog availability.

## CI and diagnostics

The Windows build workflow runs the browser-mode journey after npm ci. The Vite server runs in the dedicated e2e mode. In that mode, src/main.tsx waits for the Tauri service's mock registry and an explicit ready signal before mounting React, preventing startup IPC calls from racing the mock registration.

When the test fails, the WDIO hook writes a screenshot and JSON diagnostic (failed test, error, URL, and a bounded DOM snapshot) to artifacts/e2e/. GitHub Actions uploads that directory even on failure.

## Coverage boundary

| Area | Covered here |
| --- | --- |
| React screens and app-owned navigation | Yes |
| Tauri command call arguments and mocked responses | Yes |
| Failure and retry UI | Yes |
| Rust command implementation | No |
| Native Tauri window / Windows WebView2 | No |
| Android WebView / device Back button | No |
| Actual video playback or production media hosts | No |

The CI result must be green before treating this browser-mode setup as verified on the supported Windows runner.
