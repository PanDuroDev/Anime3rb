# Accessibility manual test checklist

Run this checklist in a desktop browser with a keyboard, then repeat the relevant playback and navigation steps on Android with an external keyboard. Use a screen reader such as NVDA on Windows or TalkBack on Android for announcement checks.

## Keyboard navigation

- [ ] Press Tab from the top of each core screen. The “Skip to main content” link appears with visible focus and moves focus to the main landmark when activated.
- [ ] Use the main navigation and search without a mouse. The search field, submit button, and active navigation item have understandable names and state.
- [ ] In Home, Search, and Browse, use Tab/Shift+Tab and Enter/Space to operate anime cards, shelf scrolling controls, retry, and previous/next page buttons.
- [ ] On anime details, reach the Play button, episode search, episode cards, and pagination. Confirm focus remains visible and the poster has a useful text alternative.
- [ ] On Watch, use Previous/Next, episode search, sidebar cards, and pagination. The active episode is announced as the current item.
- [ ] In the player, reach playback, seek, volume, theater, picture-in-picture, settings, lock, and fullscreen controls by keyboard. Disabled controls remain identifiable and unavailable.

## Dialog and focus behavior

- [ ] Open Player settings. Focus moves to the first available action and the trigger exposes expanded state and its controls relationship.
- [ ] Open Quality settings. Focus moves to “Back to settings”. Press Escape from either page; the panel closes and focus returns to the Settings trigger.
- [ ] Close settings by clicking outside. Focus stays with the control that received the outside interaction rather than being stolen by the player.

## Screen-reader announcements

- [ ] Loading states for Home, Search, Browse, anime details, Watch, and video playback are announced with useful context.
- [ ] Search and Browse announce the completed result count/page. Empty results and request errors are distinguishable; retry remains available.
- [ ] Player loading/buffering messages and fatal errors are announced without repeatedly announcing the visual spinner.
- [ ] Update download progress exposes its label and numeric value.

## Motion and visual focus

- [ ] Enable the operating system’s reduced-motion preference. Shelf scrolling becomes immediate and nonessential CSS transitions/animations are reduced.
- [ ] Move through controls with Tab and Shift+Tab. Focus remains clearly visible, including search inputs and player controls.
- [ ] Confirm narrow/mobile layouts remain usable at 200% browser zoom.

## Scope notes

This checklist is a manual verification aid, not a claim of WCAG certification. Record browser, operating system, screen reader, and failures when running it. Automated component tests do not cover native Tauri windows, every WebView version, or all screen-reader/browser combinations.
