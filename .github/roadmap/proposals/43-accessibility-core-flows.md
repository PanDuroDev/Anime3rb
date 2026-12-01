# Improve keyboard and screen-reader accessibility across core flows

## Goal
Make essential actions usable without a mouse and improve clarity for assistive technologies across the main navigation, Search/Browse, anime details, Watch, dialogs, and player controls.

## Implemented

- Added a skip link, named search/navigation landmarks, page-level headings, and focus transfer to the main landmark after route changes.
- Added concise Search/Browse loading and result announcements, a useful anime-poster alternative, current-episode state, and labelled Watch navigation groups.
- Labelled the player region and media element; exposed loading, buffering, error, expanded, selected-source, and switch states.
- Added focus entry and Escape/source-selection focus restoration for the Player settings panel.
- Added stronger visible focus treatment, a screen-reader-only utility, and reduced-motion support for CSS effects and shelf scrolling.
- Added component tests and `docs/testing/accessibility-manual-checklist.md`.

## Scope boundaries

- No visual-system redesign or new component library.
- No playback policy or source-selection behavior changes.
- No duplicate localization/RTL work from PRs #103 and #104.
- No claim of full WCAG certification.

## Acceptance coverage

- [x] Keyboard skip path and main-content focus after route changes.
- [x] Accessible names and selected/current/expanded states for the touched controls.
- [x] Visible focus styles and predictable Player settings focus behavior.
- [x] Concise announcements for Search/Browse results and playback loading/error states.
- [x] Reduced-motion support in styles and programmatic shelf scrolling.
- [x] Automated component tests and documented manual verification steps.

## Validation

The existing pull-request build workflow runs the component suite and frontend type-check. A real-browser and screen-reader pass remains a manual verification step; this PR does not claim WCAG certification.

**Implementation:** this PR now includes the application changes and tests described above.