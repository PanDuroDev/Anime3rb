## Goal
Show a small set of titles related to the anime currently being viewed, using verified provider relationships or shared metadata.

## User benefit
Supports basic discovery without requiring watch history, an account, or personal profiling.

## Scope
- Use a documented related-title endpoint or a transparent genre/metadata similarity rule.
- Exclude the current title and duplicate results.
- Reuse the existing anime-card presentation and safe navigation.
- Show a useful empty state when no reliable relation exists.

## Out of scope
No personal recommendations, user-history analysis, AI claims, or fabricated similarity scores.

## Acceptance
Every suggestion has a traceable relationship signal; duplicates/current title are excluded; sparse metadata does not produce random results; selecting a card opens the correct title; tests cover filtering and empty data.

**Dependency:** can use the normalized metadata layer; coordinate detail-page placement with the richer metadata PR.
