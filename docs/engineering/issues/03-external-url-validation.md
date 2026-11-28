## Problem

The native Tauri boundary previously trusted URLs supplied by the frontend and URLs extracted from remote episode markup. The `anime` and `episode` commands could fetch arbitrary page URLs, and an extracted player URL could be fetched or opened in a capture WebView without validating its destination. Parsed video sources were accepted when their `src` field was merely non-empty.

## Implemented changes

- Validate anime page URLs as HTTPS URLs on `anime3rb.com` or `www.anime3rb.com`, with the exact `/titles/{slug}` route shape.
- Validate episode page URLs against the same host and authority rules, with the exact `/episode/{slug}` route shape, before making a request.
- Validate extracted player URLs before the HTTP request and again at the WebView creation boundary. Only HTTPS `vid3rb.com` hosts and exact `/player` or `/embed` route boundaries are accepted. The temporary capture WebView blocks top-level navigation outside those approved player routes, and the capture script exits immediately in untrusted subframes.
- Validate video source URLs as HTTPS URLs with a public domain authority, no embedded credentials, no non-default port, no fragment, and no localhost, common local-network suffix, or IP-literal host (including bracketed IPv6 and shorthand IPv4 forms). This deliberately avoids pinning stream playback to a single provider CDN hostname.
- Apply equivalent exact-host and authority checks to Vid3rb thumbnail VTT URLs and Anime3rb image-proxy URLs. The image proxy refuses redirects rather than following a trusted image URL to another origin.
- Reject automatic HTTP redirects in the shared native page-fetch helper so a validated starting URL cannot silently redirect the native client to another destination.
- Add deterministic unit tests for accepted routes, deceptive hosts, route-prefix confusion, credentials, ports, invalid schemes, local/IP hosts, media-proxy URLs, extracted player URLs, and mixed valid/invalid source payloads.

## Security boundary

The video source policy is intentionally broader than the Anime3rb/player-page policy because stream URLs are provider/CDN URLs and may use signed, changing hostnames. The native app does not fetch those stream URLs through the shared page-fetch helper; it returns only validated HTTPS URLs for playback. This policy is transport/authority validation, not a guarantee that every public HTTPS host is trustworthy.

## Validation

- Added Rust unit tests in `src-tauri/src/scrape.rs` under `external_url_validation_tests`.
- CI runs the focused suite with `cargo test --manifest-path src-tauri/Cargo.toml --lib external_url_validation_tests` on the Windows build runner.
- Verify real playback on desktop and Android against the providers currently returned by Anime3rb. Redirect-dependent page endpoints should be checked because the shared native fetcher now refuses redirects.

