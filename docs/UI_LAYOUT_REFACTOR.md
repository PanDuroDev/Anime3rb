# UI Layout Refactor

## Scope

This change reorganizes the placement, hierarchy, and responsive presentation of existing Anime3rb UI. It does not add catalog, playback, search, profile, or account capabilities and does not change API contracts or playback behavior.

## Reference principles

The implementation uses established streaming and platform layout patterns as references, not as templates to copy.

- **HIDIVE — App Improvements (January 21, 2026):** the official product update describes a redesigned home and browsing/search experience, curated collection rows, personalized and related anime, and a Continue Watching area. The relevant lesson for Anime3rb is to give discovery shelves clear grouping and keep existing viewing progress easy to resume. This PR only reorganizes existing rails; it does not introduce the collections or recommendation features described by HIDIVE.  
  https://news.hidive.com/2026/1/21/hidive-app-improvements-are-here
- **Crunchyroll — Getting started on the website:** the official help article documents the series/content discovery experience, watch queue, watch history, and personalized recommendations. This reinforces keeping series context and episode context distinct, and making it clear where a user resumes a title.  
  https://help.crunchyroll.com/hc/en-us/articles/22728708616852-Getting-started-on-Crunchyroll-website
- **Crunchyroll — Mark episodes, seasons, and shows as watched:** the official workflow uses Continue Watching and series pages as entry points into episode-level progress. This supports making episode identity, current position, and watched state scannable in episode lists.  
  https://help.crunchyroll.com/hc/en-us/articles/31320247305748-How-do-I-mark-episodes-seasons-and-shows-as-watched
- **Apple Human Interface Guidelines — Layout:** prioritize content by importance, group related information, use progressive disclosure for media-heavy layouts, and adapt layout to the actual available window size.  
  https://developer.apple.com/design/human-interface-guidelines/layout
- **Android Developers — Layouts and navigation patterns:** choose responsive navigation/layout patterns according to available window size rather than assuming every phone, tablet, or desktop has one fixed geometry.  
  https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns

## Changes in this PR

### Watch experience

- Replace the separate global header plus episode toolbar with one contextual watch toolbar.
- Preserve the existing Home, Browse, Back-to-series, Previous, and Next destinations/actions within that toolbar.
- Include the anime title alongside the current episode context.
- Use a compact image-and-text episode row instead of a full-cover background image for every sidebar item.
- Give the current episode a persistent accent treatment.
- Keep the desktop sidebar scrollable and sticky, but let the episode list become normal page content on tablet/mobile.
- Collapse the two-column watch layout at 920px so the player is not squeezed into a narrow column.
- Keep the active episode centered in the desktop sidebar and re-evaluate it after window resizing.

### Anime details

- Place the primary Play action immediately after the title and metadata, before the synopsis.
- Use compact thumbnail-and-text episode rows on phone-sized viewports, separating episode identity and labels from busy artwork.

### Browse

- Keep the existing page controls above the catalog and repeat them after the grid so users do not need to scroll back to the top to change pages.

### Layering

- Keep the update notice below theater playback so it cannot cover the immersive player layer.

## Validation matrix

Check the layout at representative viewport sizes:

- 360 × 800 and 390 × 844: watch toolbar fit, two-column episode cards, normal page scrolling, long titles.
- 430 × 932: player controls and watch list spacing.
- 768 × 1024 and 900 × 700: sidebar collapse before the player becomes too narrow.
- 1024 × 768 and 1280 × 820: desktop player/sidebar balance.
- 1920 × 1080: centered content width and sidebar proportion.

Also verify loading skeletons, an empty search result, a long anime/episode title, a current episode in the sidebar, and an update notice while theater mode is active.

## Non-goals

- No new features or new data sources.
- No redesign of the player interaction model.
- No API, scraper, Rust, updater, or security changes.
- No change to the existing content or order supplied by the catalog source.
