## Problem
The Rust `image` command reads the complete response body into memory with `res.bytes()` and then Base64-encodes it. The response is checked for status and image MIME type, but there is no maximum download size.

## Impact
An unusually large or malicious response can cause excessive memory use in the desktop or Android process. Base64 encoding increases the memory required beyond the original response size.

## Affected area
- `src-tauri/src/scrape.rs`
- Tauri `image` command
- Frontend image loading in `src/components/Img.tsx`

## Expected outcome
The image proxy should enforce a documented maximum size before buffering or encoding the entire response. The limit must remain effective when Content-Length is missing or inaccurate.

## Completion criteria
- Oversized declared Content-Length values are rejected early.
- Streamed bytes are counted and capped while downloading.
- Empty and non-image responses continue to be rejected.
- The selected limit is compatible with the artwork sizes the application actually uses.
- Tests cover below-limit, exact-limit and over-limit responses.

## Validation to perform
Exercise responses with and without Content-Length, including a body that crosses the limit after multiple chunks. Confirm the normal catalog and episode artwork still loads.

---

**Tracking only:** this file records the problem and expected outcome. It does not change the image proxy.