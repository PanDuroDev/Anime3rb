## Goal
Separate pure response parsing and normalization from HTTP and WebView orchestration in the large Rust scraper module.

## User benefit
Makes provider payload handling easier to test without changing how requests are made or how the frontend receives data.

## Scope
- Move pure parsing/normalization functions into focused Rust modules.
- Define explicit input/output types at the module boundary.
- Preserve validation, Premium filtering, quality normalization, and error semantics.
- Add tests for valid, malformed, missing, and unsupported provider fields.

## Out of scope
No HTTP request changes, WebView capture changes, frontend API changes, or new providers.

## Acceptance
Parsing can be tested independently; existing URL/source validation and filtering behavior remains unchanged; no duplicate validation logic is introduced; Rust tests pass; serialized frontend contracts remain identical.

**Coordination:** this is the first scraper extraction stage. Keep request/capture ownership for the follow-up networking proposal.
