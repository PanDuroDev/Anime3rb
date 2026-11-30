# Captured source responses stop extraction before validation

**Severity:** P1 — one unrelated or malformed response can prevent the player from receiving the actual video sources  
**Area:** Rust scraper, temporary Vid3rb WebView capture  
**Files:** `src-tauri/src/scrape.rs`

## Problem

The WebView capture hook treats the first successful HTTP response whose URL contains the text `/sources` as the final source response. It sets `sourceFound = true` before checking whether the response body is a supported source payload.

The native callback server also accepts the first non-empty POST and stops listening. Only after that does `browser_sources_once()` call `parse_video_sources()`, which can reject the body because it is not JSON, does not contain a recognized source list, or has no valid HTTPS video URL.

As a result, a valid `video_sources` payload or a later source-list response can be ignored after an earlier unrelated, empty, or malformed response wins the capture race.

## Why it happens

- `SOURCE_HOOK.isSources()` uses `String(url).indexOf("/sources") !== -1`. It does not parse the URL or verify an exact endpoint path, so unrelated routes or query strings can match.
- `sendResponse()` checks only the HTTP status range and whether the body is non-empty. It sets `sourceFound = true` and stores the body before validating its JSON structure or source URLs.
- The XHR and Fetch hooks both pass the first matching response to `sendResponse()`. The inline `video_sources` polling also shares the same one-shot flag.
- `callback_server()` sends a successful response and stops after the first non-empty POST, regardless of whether the body contains playable sources.
- `browser_sources_once()` parses the received body only after the callback server has stopped and the temporary WebView has been closed. `browser_sources()` can try a separate visible capture after an error, but it cannot continue waiting for a later valid response in the original WebView.

The native parser already performs useful validation: it recognizes the supported source-list shapes and filters out URLs that fail `valid_video_source_url()`. Existing parser tests cover malformed JSON and payloads without playable URLs. The missing piece is applying that validation before the one-shot capture is considered complete.

## Impact

- A 200 response containing an error object, an empty list, or an unsupported response shape can terminate capture before the real source list arrives.
- A URL that merely contains `/sources` can win even when it is not the endpoint that returns the playable source list.
- The user may see a source-extraction failure even though the player page later populates a valid `video_sources` array.
- The current parser's error message can describe the rejected response, but it does not recover the valid response that was ignored.

## Suggested direction

1. Identify the actual source-list request contract from the player page and match it precisely. Parse candidate URLs and check the intended host, path, and method rather than searching the full URL for a substring.
2. Validate each candidate body against the same source-list rules used by the native parser. Do not set the one-shot success flag or stop the callback listener until at least one supported HTTPS video source is present.
3. Keep listening after invalid, empty, or unrelated responses so a later XHR, Fetch, or inline `video_sources` value can be accepted.
4. Preserve a finite capture deadline. If no valid source appears before it expires, return a clear timeout or invalid-source error rather than waiting indefinitely.
5. Keep the desktop and Android Local Network Access flow intact; validation and retries must not bypass the existing user-gesture permission path.
6. Avoid treating a failed loopback handoff as a successfully captured response, and make sure duplicate valid notifications cannot cause multiple completions.

## Regression coverage

Add deterministic tests for:

- A 200 response containing invalid JSON.
- A 200 response containing an error object or an empty source list.
- A recognized list with no valid HTTPS `src` values.
- A URL that contains `/sources` in an unrelated path or query string.
- An invalid response arriving before a later valid response; the later response must be accepted.
- Multiple candidate requests and duplicate notifications.
- No valid response before the deadline, which must return a bounded and meaningful failure.

The existing `source_parser_tests` verify parser behavior only; they do not exercise the capture hook's first-response-wins behavior or the callback listener's retry semantics.

## Review and verification

Static review confirmed the ordering issue in `SOURCE_HOOK`, `callback_server()`, and `browser_sources_once()`. The current PR branch's Windows and Android workflow jobs completed successfully, but the branch initially contained no changed files, so those builds do not validate a fix for this finding.

This document records the audit only. No application code, capture behavior, or runtime policy is changed by this PR.
