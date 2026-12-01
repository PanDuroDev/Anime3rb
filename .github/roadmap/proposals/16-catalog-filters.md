## Implemented

Browse now exposes verified catalog filters:

- Genre options are limited to a curated set of provider-backed routes.
- Type options are read from supported /titles/list/{type} navigation links.
- Both route families preserve the provider's existing ?page={page} pagination.
- Selected values are validated against the supported provider options.
- Genre and type are mutually exclusive because no combined route was verified.
- Year and airing-status controls are omitted because the catalog interface does not expose reliable route mappings.

The active filter is serialized in the Browse URL, survives pagination and browser/app navigation, and can be cleared with Reset filters. Empty results and request failures remain distinct.

Sorting, search ranking, and unrelated scraper behavior remain out of scope.
