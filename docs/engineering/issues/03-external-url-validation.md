## Problem
The `anime` and `episode` Tauri commands accept page URLs without applying the same strict validation used by some other commands. The episode command extracts a player URL from remote HTML and then fetches it and may open it in a WebView. The parsed video-source payload is primarily checked for a non-empty source string rather than a documented trust policy.

## Impact
The native layer is a trust boundary. Relying only on the current React UI to provide expected URLs leaves the commands less robust when called with malformed, unexpected or compromised input. An unsafe extracted player URL could cause the app to contact an unintended destination or create an unexpected capture WebView.

## Affected area
- `src-tauri/src/scrape.rs`
- Tauri command input validation
- Player source parsing and capture WebView creation

## Expected outcome
Anime and episode page inputs should be limited to the intended HTTPS Anime3rb host and route shape. Extracted player-page URLs should be validated against the actual supported player-host policy before any request or WebView creation. Video sources should follow an explicit, reviewed scheme/host policy that does not accidentally reject legitimate provider/CDN URLs.

## Completion criteria
- Invalid schemes, deceptive hostnames, credentials, unexpected ports and wrong route shapes are rejected before network access.
- Player URLs are checked before both HTTP fetching and capture WebView creation.
- Supported video-host behavior is documented and tested against representative real source formats.
- Tests cover malformed URLs, host confusion, invalid schemes and legitimate supported URLs.

## Validation to perform
Add deterministic URL-validation tests and verify real playback against the provider domains the application currently supports. Treat this as trust-boundary hardening, not as a claim that a remotely exploitable vulnerability has already been demonstrated.

---

**Tracking only:** this file records the problem and expected outcome. It does not add validators or change request behavior.