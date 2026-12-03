# Issue #192: Movie and series model migration

## Status

Blocked pending the shared media contract and provider-aware route work. This document records the dependency boundary; it does not introduce a parallel media model.

## Current implementation

- `src/lib/api.ts` exposes an `Anime` type with a required `episodes: Episode[]` collection and no explicit media kind or stable media identity.
- `src/lib/routes.ts` models watch navigation as `{ kind: "watch"; url: string; number: number }`, so every watch URL assumes an episode number.
- `src/screens/AnimeScreen.tsx` always renders an episode count, an episode list, and a `Play episode N` action.
- `src/screens/WatchScreen.tsx` resolves the current playback target by finding an episode number in that array and renders an episode sidebar.
- `src-tauri/src/scrape.rs` currently has movie-specific parsing tests that fall back to the movie's episode link, preserving the synthetic episode-1 shape.

## Blocking contract work

### Issue #198 — Provider registry and shared media contracts

This issue defines the provider-neutral Rust and TypeScript contracts, including `MediaWork` and `PlaybackItem`, along with provider capabilities and playback offers. The stable identity and playback-item shape are direct dependencies of #192. Creating local versions of those contracts here would duplicate or guess the shared model that #198 is responsible for establishing.

### Issue #195 — Provider-aware routes

This issue owns the provider-aware route model and compatibility for existing `anime3rb://` links, including movie, series, and episode route kinds. The media-only watch route and stable media identity required by #192 overlap directly with that work.

## Implementation boundary

Do not add production model, Rust command, route, detail-screen, watch-screen, or styling changes for #192 until #198 and #195 establish the shared contracts. Once those contracts are merged, implement #192 on top of them:

1. Represent anime, movies, and series explicitly without synthetic episode records.
2. Represent seasons and their episodes for series.
3. Give movies a standalone playback item and detail-page variant with no episode list or Episode 1 label.
4. Resolve media-only playback through the agreed route contract.
5. Preserve the current anime experience and add focused tests for anime, movies, and series.

No visual redesign is proposed in this dependency checkpoint. Any later UI changes must continue using the existing monochrome tokens and components in `src/styles/foundation.css`.
