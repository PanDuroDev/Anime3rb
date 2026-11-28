## Implemented

- Added one process-wide reqwest::Client for the primary Anime3rb scraper.
- Reused the same client in the page-fetch helper, Livewire search flow, and image proxy so requests can share a connection pool.
- Preserved the scraper user agent, referer and language headers, the 8-second connection timeout, the 20-second page-fetch timeout, and the 15-second image-proxy timeout. The search flow retains its previous lack of a total request timeout.
- Kept Kitsu, AniZip, FillerLists/AniFillerPedia, and Nogitsu clients separate because they have provider-specific user-agent, timeout, or rate-limit policies.
- Added a unit test that verifies the scraper client accessor returns the same process-wide client.

## Validation

- The Windows CI job runs the focused scraper_client_reuse_tests Rust test before packaging.
- The existing Windows and Android build jobs compile the updated application.
- Manual home, search, anime, episode, and image-loading smoke tests on desktop and a physical Android device remain runtime checks beyond CI.
