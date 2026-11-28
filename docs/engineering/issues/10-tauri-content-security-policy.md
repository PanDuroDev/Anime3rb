## Problem
The Tauri configuration sets `app.security.csp` to `null`, so the application WebView has no explicit Content Security Policy defined by the project.

## Impact
Without an explicit policy, the application has fewer restrictions on which content sources and script-loading behaviors the WebView may accept. However, Anime3rb relies on remote artwork, video/CDN hosts, updater endpoints and local Tauri functionality, so applying an unresearched restrictive policy could also break playback or updates.

## Affected area
- `src-tauri/tauri.conf.json`
- Local frontend asset loading and Tauri IPC
- Remote image, video and thumbnail providers
- Update and release endpoints

## Expected outcome
Define a least-privilege CSP based on an inventory of the application's actual runtime network requirements. The policy must be compatible with the embedded frontend, Tauri IPC and the media providers currently used by the player.

## Completion criteria
- Required `default-src`, `script-src`, `style-src`, `img-src`, `media-src`, `connect-src` and other applicable directives are reviewed individually.
- Only required origins and schemes are allowed; broad wildcards are avoided unless specifically justified.
- Tauri-specific IPC and asset protocols are handled according to the framework's current requirements.
- The policy does not block supported image loading, video playback, thumbnail previews, updates or Android behavior.
- Any unavoidable exceptions are documented with reasons.

## Validation to perform
Test the policy on Windows and Android with representative anime pages and video/CDN hosts, inspect WebView CSP reports/errors, and verify updater behavior. Do not enable a policy based solely on assumptions about provider hostnames.

---

**Tracking only:** this file records the problem and expected outcome. It does not enable CSP or change Tauri configuration.