## Goal
Offer Browse ordering options only when the upstream catalog exposes reliable sort fields.

## User benefit
Makes it easier to find recently updated or otherwise relevant titles without manually scanning every page.

## Scope
- Verify provider-supported sort fields and directions.
- Add only orderings that map to real upstream behavior.
- Reset pagination when sorting changes and preserve the selected order when paging.
- Define deterministic handling for missing metadata.

## Out of scope
No invented popularity/rating scores, recommendation algorithms, or genre/year filters.

## Acceptance
Every option produces the documented ordering; pagination follows the active sort; changing sort resets to the first page; missing values are handled deterministically; tests cover supported modes.

**Coordination:** separate from filter implementation to keep Browse UI and query changes reviewable.


## Implementation in this PR

- Browse reads the sorting select's actual option values, Livewire model binding, and ascending control from the provider-rendered catalog page.
- The selected option is validated against those source-provided values before a Livewire update is sent. Unsupported values are rejected.
- Results remain in the exact order returned by Anime3rb. The client does not invent rating/popularity values or sort partial pages locally.
- Pagination reapplies the active provider sort and direction, then restores the requested page after Livewire's sort-update lifecycle.
- Changing either sorting control returns Browse to page one. Missing metadata is left to the provider's own ordering behavior rather than being assigned fabricated values.
- Automated tests cover provider-option discovery, rejection of unknown fields, stable upstream order, sort reset, and sort persistence while paging.
