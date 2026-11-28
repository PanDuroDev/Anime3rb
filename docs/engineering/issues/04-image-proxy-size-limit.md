## Problem

The Rust `image` command previously buffered the complete response with `res.bytes()` and then Base64-encoded it without a maximum download size. A large or malicious response could therefore consume excessive memory.

## Implemented behavior

- Enforces a 10 MiB maximum image response size.
- Rejects a declared `Content-Length` above the limit before reading the body.
- Reads the response incrementally and checks the cumulative byte count before appending every chunk. This also enforces the limit when `Content-Length` is missing or inaccurate.
- Preserves successful-status and image MIME-type validation, and continues to reject empty responses.
- Keeps the existing frontend image-loading interface unchanged.

## Validation

Unit tests cover declared lengths below, exactly at, and above the limit; chunked bodies below and exactly at the limit; and a body that crosses the limit over multiple chunks without relying on `Content-Length`.

The selected 10 MiB cap is intended to leave room for normal catalog and episode artwork while preventing unbounded response buffering.

