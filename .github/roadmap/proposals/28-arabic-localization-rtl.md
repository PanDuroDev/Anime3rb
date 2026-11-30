## Goal
Provide a complete Arabic interface and correct right-to-left layout across the app's user-facing screens.

## User benefit
Makes the client usable for Arabic-speaking viewers instead of leaving navigation and controls in English while the content source is Arabic.

## Scope
- Translate navigation, Home, Search, Browse, anime details, Watch, dialogs, errors, Settings, and player controls.
- Apply RTL-aware layout while preserving readable numbers, URLs, quality labels, and mixed Arabic/English text.
- Verify directional icons and media controls individually; do not mirror controls when it harms usability.
- Allow switching back to English through the saved locale preference.

## Out of scope
No automatic translation of anime titles/provider metadata, machine translation, or partial RTL styling presented as complete localization.

## Acceptance
All core screens and player actions have translations; RTL works on Windows and Android at desktop/mobile sizes; English remains usable; mixed-direction text is readable; localization and visual checks cover dialogs and player states.

**Dependency:** requires the localization foundation and Settings locale preference. Keep provider-owned titles/descriptions untouched.
