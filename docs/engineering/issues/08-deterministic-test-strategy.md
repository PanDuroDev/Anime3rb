# Deterministic test strategy

## Default pull-request checks

The Windows job in `.github/workflows/build.yml` runs the complete Rust library unit-test suite:

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

This is the default deterministic suite. Parser, transformation, validation and cache tests use local values or fixed JSON fixtures. It does not need Anime3rb, AniList, AniSkip, Kitsu, AniZip or artwork-provider availability.

The scraper smoke test and the AniList/AniSkip episode lookup smoke test are marked ignored. They remain available as opt-in live integration checks:

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored
```

That command deliberately contacts upstream services and is not part of ordinary pull-request CI. A provider outage therefore cannot fail the deterministic unit-test job.

## Skip-marker transformation coverage

The AniSkip result transformation is isolated in `parse_skip_results`. Unit tests pass fixed response fixtures and cover overlapping-range merging, episode-boundary clamping, malformed intervals and ending-time calculation. The network lookup remains a separate ignored integration test.

## Frontend checks

- `npm run typecheck` runs TypeScript with `--noEmit` and is an explicit Windows CI step.
- `npm run build` runs the same type check followed by the production Vite build; Tauri invokes this command before packaging.
- No separate frontend test runner or lint tool is configured. The repository currently has no isolated frontend unit-test suite or lint configuration, so this change does not add an arbitrary framework merely to create a passing command. Existing Node-based regression tests continue to run through their dedicated package scripts and CI steps.

## Scope

The deterministic Rust suite and frontend type-check run on pull requests through the existing build workflow. Windows and Android packaging remain platform build checks. Live provider smoke tests are intentionally opt-in and are not represented as deterministic tests.
