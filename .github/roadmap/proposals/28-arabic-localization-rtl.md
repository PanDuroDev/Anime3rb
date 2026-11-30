# Add Arabic localization and RTL layout support

## Goal
Provide a complete Arabic interface with correct right-to-left layout across the app.

## User benefit
Makes the app usable for Arabic-speaking viewers and aligns the interface with the language of its main content source.

## Proposed scope
- Translate all user-facing screens, player controls, dialogs, errors, settings, and accessibility labels into clear Arabic.
- Apply document direction and layout-aware styles for RTL while preserving readable numbers, URLs, and media metadata.
- Review mixed Arabic/English text, icons, menus, progress controls, and navigation alignment.
- Add a persistent language selection that can switch between Arabic and English.

## Explicit non-goals
- Do not translate anime titles or provider-owned metadata automatically.
- Do not mirror media timelines or playback controls where RTL mirroring would reduce usability.
- Do not ship partial Arabic strings that silently fall back to inconsistent layouts.

## Acceptance criteria
- [ ] All primary screens have complete Arabic translations.
- [ ] RTL layout is correct on Windows and Android at desktop and mobile widths.
- [ ] English remains fully usable and can be selected again.
- [ ] Mixed-direction labels, URLs, numbers, and quality names remain readable.
- [ ] Visual and localization tests cover core screens, dialogs, and the player.

## Dependencies and coordination
Depends on the internationalization foundation and Settings locale preference. Implement after the localization API is stable.

## Work constraints
- Inspect the current data formats, build workflow, and open PRs before implementation.
- Preserve user data and backward compatibility where applicable.
- Never commit secrets or claim validation without successful checks.
- Keep this work isolated from unrelated platform or UI changes.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document contains no implementation.
