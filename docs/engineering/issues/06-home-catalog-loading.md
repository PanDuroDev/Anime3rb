## Problem

The Rust `home()` command previously fetched catalog pages 1, 2 and 3 sequentially and converted request failures into empty lists. This made home loading slower and hid partial upstream failures.

## Implemented

- Fetch the three independent catalog pages concurrently with a fixed maximum of three in-flight requests.
- Preserve catalog page order regardless of request completion order.
- Keep successful page data when another page fails.
- Distinguish a successful empty page from a failed request.
- Log page-specific upstream failures in the native process and return sanitized, optional warnings to the frontend.
- Keep the latest-episodes rail available when catalog requests fail.
- Return a useful error only when catalog requests fail and no usable episode or catalog content remains.
- Omit the optional `warnings` field from successful home responses, preserving the existing response shape when there are no partial failures.

## Validation

The deterministic `home_catalog_loading_tests` suite covers:

- Concurrent loading of all three pages and stable page ordering.
- One-page failure with successful data preserved.
- Multiple page failures with successful data preserved.
- Valid empty pages without false failure reporting.
- Total catalog failure when no episode data remains.
- Episode-rail fallback when every catalog page fails.

A dedicated Windows GitHub Actions workflow runs this focused test suite whenever the Rust scraper or its build inputs change. The regular pull-request workflow continues to build the Windows and Android application targets.
