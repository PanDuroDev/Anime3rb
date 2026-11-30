# Add opt-in notifications for followed anime releases

## Goal
Notify users about verified new/upcoming episodes for anime they follow, only on platforms where notification delivery can be implemented reliably.

## User benefit
Reduces repeated manual checking for new releases.

## Scope
- Add an explicit notification preference and permission explanation in Settings.
- Consume verified release events from the schedule/data source selected by the release-schedule work.
- Deduplicate events and provide opt-out controls.
- Document whether alerts work only while the app is running or through a supported background mechanism.

## Out of scope
No unsolicited notifications, aggressive background polling, push infrastructure, or promise of delivery while the app is closed without a tested platform mechanism.

## Acceptance criteria
- Notifications require opt-in and platform permission.
- Duplicate events do not repeat.
- Users can disable notifications.
- Unsupported platforms explain the limitation.
- Tests cover consent and deduplication.

## Dependencies
Requires a reliable release-event source and the Settings page. Do not begin before those capabilities are verified.

## PR type
Planning proposal only. No notifications are implemented here.