## Problem
Several core source files have grown to contain multiple unrelated responsibilities. Approximate sizes from the audit were: `src/App.tsx` about 1,012 lines, `src/components/Player.tsx` about 933 lines, `src/styles.css` about 1,957 lines and `src-tauri/src/scrape.rs` about 2,288 lines.

The Rust scraper combines Anime3rb page parsing, artwork-provider integrations, filler metadata, image proxying, thumbnail handling and player-source capture. The React app combines multiple page views and shared UI responsibilities, while the player mixes playback state, media events, keyboard handling, controls and touch gestures.

## Impact
Large mixed-responsibility modules make changes harder to review, increase the chance of unrelated regressions and make isolated testing more difficult. Shared code and feature-specific behavior are harder to locate and maintain.

## Affected area
- `src/App.tsx`
- `src/components/Player.tsx`
- `src/styles.css` and `src/styles/`
- `src-tauri/src/scrape.rs`
- Module boundaries and imports

## Implementation progress

### Completed in PR 45
- Split the monolithic stylesheet into ordered foundation, layout, cards, anime, watch, player, responsive and update-banner files.
- Kept `src/styles.css` as the single stylesheet entry point and preserved the original CSS section order and declarations.
- This extraction is structural only: selectors and declarations were moved without intentional visual or behavior changes.

### Remaining incremental work
- Extract Home, Search, Browse, Anime and Watch views from `src/App.tsx`, keeping shared navigation, cards and rails in reusable modules.
- Separate Player state, media events, keyboard handling and touch gestures from control markup.
- Split Rust scraping, artwork providers, filler metadata and player capture into focused modules while preserving public Tauri command contracts.

## Expected outcome
Responsibilities should be separated incrementally by feature and layer while preserving existing behavior and public Tauri command contracts. This is a sequence of small, reviewable refactors, not a single broad rewrite.

## Completion criteria
- Page-level React views are separated from shared navigation/cards/rails where appropriate.
- Player-specific hooks and playback logic can be reasoned about independently from control markup.
- Rust site scraping, provider integrations, artwork handling and player capture have clearer module boundaries.
- Feature styles can be located and maintained without a monolithic stylesheet.
- Refactors retain clear ownership, minimal API churn and regression coverage.

## Validation to perform
- Run `npm run build` after frontend extractions.
- Run the Rust library tests after scraper/player-capture extractions.
- Compare the affected screens and player behavior on desktop and Android after each relevant extraction.
- Avoid moving code solely to reduce line counts; keep each change focused on one responsibility.
