## Goal
Move user-facing UI text behind a consistent, typed localization layer that can support Arabic and other languages.

## User benefit
Makes translations maintainable and prevents hard-coded strings from being scattered across screens and player controls.

## Scope
- Select a lightweight approach compatible with React, Vite, and Tauri.
- Define typed translation keys, locale resources, and a predictable fallback.
- Add locale detection and a persisted locale preference contract.
- Support dynamic messages, pluralization, dates, and accessibility labels.

## Out of scope
No full translation pass, runtime machine translation, or RTL visual redesign in this foundation PR.

## Acceptance
Screens can migrate incrementally without behavior changes; missing keys fall back predictably; dynamic/accessibility text is localizable; tests cover lookup and fallback; no UI displays raw keys.

**Dependency:** foundation for Arabic/RTL localization. Coordinate the saved locale preference with the Settings page.
