# Improve keyboard and screen-reader accessibility across core flows

## Goal
Audit and fix concrete accessibility gaps in the main navigation, Search/Browse, anime details, Watch page, dialogs, and player controls.

## User benefit
Makes essential actions usable without a mouse and improves clarity for assistive technologies, including icon-only controls and dynamic loading/error states.

## Proposed scope
- Review semantic landmarks, heading order, accessible names, roles/states, and keyboard reachability on the core screens.
- Fix missing or ambiguous accessible names for icon-only actions and meaningful images.
- Ensure menus/dialog-like panels expose appropriate semantics and predictable focus/escape behavior where applicable.
- Make loading, error, and result updates understandable to assistive technologies without excessive announcements.
- Verify visible focus indicators and contrast for interactive controls; respect reduced-motion preferences for nonessential animation.

## Explicit non-goals
- Do not redesign the visual system or introduce a new component library.
- Do not claim full WCAG certification from an automated scan.
- Do not duplicate localization/RTL work owned by PRs #103 and #104.
- Do not change playback behavior except where needed to make existing controls accessible.

## Acceptance criteria
- [ ] Core flows can be completed using keyboard alone.
- [ ] Icon-only interactive controls have meaningful accessible names and state.
- [ ] Focus is visible and not lost when menus or dialogs open/close.
- [ ] Dynamic loading/error states expose useful announcements.
- [ ] Reduced-motion preference is respected for nonessential motion.
- [ ] A documented manual test checklist and automated checks cover the changed controls.

## Dependencies and coordination
Build on the component-test foundation in PR #107 where practical. Coordinate player-file ownership with PR #111 and localization/RTL work.

## Work constraints
- Inspect the current main branch and all related open PRs before implementation.
- Keep this work limited to the behavior described here.
- Add focused tests and report actual platform/test coverage.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document does not implement the feature or change runtime behavior.
