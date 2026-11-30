## Goal
Add a real in-app navigation history and connect Android system Back to it.

## User benefit
Returning from an anime or watch page restores the screen the user came from, including relevant search or Browse context, instead of jumping to an unrelated default screen.

## Scope
- Define push, replace, and back behavior for existing destinations.
- Preserve the query/page state needed to restore the previous screen.
- Handle Android system Back using the same navigation state.
- Clean up Watch-page resources when leaving playback.

## Out of scope
No URL routes/deep links, navigation redesign, or changes to playback-progress rules.

## Acceptance
Back restores the previous destination; root Back follows platform exit behavior; repeated navigation does not corrupt history; tests cover nested and root navigation.

**Dependency:** agree on one navigation-state model with the deep-link proposal. This PR is documentation only.
