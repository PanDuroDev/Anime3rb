# Validate captured source responses before stopping extraction

**Severity:** P1 — one unrelated or malformed response could prevent the player from receiving the actual video sources  
**Area:** Rust scraper, temporary Vid3rb WebView capture  
**Implementation:** `src-tauri/src/scrape.rs`

## Finding

The original capture hook treated the first successful HTTP response whose URL contained the text `/sources` as final. It set `sourceFound` before checking whether the body contained a supported source list.

The loopback callback server also accepted the first non-empty POST and stopped listening. `parse_video_sources()` only ran after that listener stopped and the temporary WebView closed. An unrelated route, error object, empty list, or list without a valid HTTPS `src` could therefore win the race and hide a later valid response.

## Implemented changes

- Parse candidate request URLs with the URL API. Only HTTPS requests to `vid3rb.com` or its subdomains with a terminal `/sources` path segment are observed; query-string text and unrelated path segments no longer match. GET and POST are supported.
- Preserve both XHR and Fetch observation. The Fetch hook still reads a cloned response and returns the original response to the player.
- Keep the existing inline `video_sources` polling fallback for WebViews where the initialization script runs after page scripts.
- Keep Android Local Network Access permission handling and its user-gesture continuation path.
- Restrict the native loopback receiver to `POST /capture` (and handle `OPTIONS` preflight). Other paths and methods are rejected.
- Make `parse_video_sources()` the authoritative validator. Malformed JSON, unsupported payload shapes, empty raw lists, and lists without a supported HTTPS video URL are rejected. If the Premium policy in PR #71 later filters every otherwise-valid source, its intentionally empty post-policy result is preserved for the player UI rather than being converted into a capture timeout.
- Return HTTP 422 for invalid candidates and keep the listener open. Later candidates are queued while a request is in flight; rejected bodies are remembered in a bounded list to avoid repeatedly posting the same invalid inline payload.
- Complete the capture channel only after a valid list is accepted. The channel now carries the already-parsed `Vec<Value>`, so validation is not deferred until after the WebView closes.
- Keep the existing finite receive timeout and make its error explicitly refer to waiting for a valid source response.

## Regression coverage added

The new `source_capture_validation_tests` cover:

- Rejecting non-capture paths and unsupported methods while allowing the preflight method.
- Rejecting invalid JSON, error objects, empty raw lists, entries without `src`, and non-HTTPS URLs.
- Accepting a list with a valid playable HTTPS URL.
- Exercising the real loopback listener in sequence: an invalid POST receives 422, an unrelated route receives 404, and a later valid POST receives 200 and supplies the accepted source list.

The existing `source_parser_tests` remain unchanged.

## Integration boundaries

Only this PR's capture code in `src-tauri/src/scrape.rs` and this audit record are changed. No player UI, API types, package scripts, or shared CI workflow files are modified.

Other open PRs were checked before implementation. PRs #69 and #71 also edit `scrape.rs`, but their source metadata, episode mapping, and Premium-policy changes are separate from the capture-hook and callback-server sections changed here.

## Verification limits

The current branch's Windows and Android CI runs are being checked. They run the Rust library tests and the platform builds. PR #71's all-Premium policy result is intentionally allowed to pass through as an empty post-filter list; the parser still rejects an empty upstream response before policy filtering.

The matcher intentionally requires the provider request path to end in `/sources` on a trusted Vid3rb host. The provider's live endpoint is not documented in the repository, and a physical-device playback check has not been performed here. Confirming the current live player request contract and playback on a device remains the final integration check; CI compilation alone cannot prove that the upstream site has not changed its route.
