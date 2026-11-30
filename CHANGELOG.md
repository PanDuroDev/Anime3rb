# Changelog

## 0.3.6 — 2026-11-30

- Restructures the video player settings into a main view and a dedicated Quality subpage.
- Keeps Cinematic light directly accessible through an animated toggle instead of On/Off text.
- Uses the application's shared icon component and icon library for the Quality page back button.
- Preserves existing quality selection, retry, Premium, and Failed behavior.
- Publishes Windows x64 NSIS/MSI installers and per-ABI Android debug APKs for arm, arm64, x86, and x86_64.
- [GitHub release](https://github.com/PanDuroDev/Anime3rb/releases/tag/v0.3.6) — includes the updater manifest and Windows updater signature files.

## 0.1.4

- Refines the video player to align its seek bar, progress gradient, hover preview, settings panel, and control behavior with Anime3rb-Skin.
- Adds more reliable seeking and duration updates, keyboard-focus recovery, and automatic cursor hiding during playback.
- Improves Skip / Next pill reveal and interaction while preserving touch-friendly mobile behavior and app-specific theater, picture-in-picture, lock, and playback-progress features.
- Provides updated Windows installers and Android debug test APKs through GitHub Actions artifacts.

## 0.1.3

- Introduces the first shared Anime3rb design foundation, including reusable design tokens and a shared icon component.
- Adds skeleton loading layouts and consistent error and empty states across the main views.
- Improves image loading placeholders and consistent poster sizing.
- Refines navigation, focus states, player controls, and scrollbar styling.
- Provides Windows installers and Android test APKs through downloadable GitHub Actions artifacts. This is an Actions build, not a published GitHub Release.
