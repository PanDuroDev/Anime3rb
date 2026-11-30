# Add opt-in notifications for followed anime releases

## Goal
Notify users when a followed anime has a verified upcoming/new episode, using supported desktop or Android notification APIs.

## User benefit
Reduces the need to keep checking anime pages for new episodes.

## Proposed scope
- Add a notification preference and permission explanation in the Settings page.
- Use verified schedule or new-episode events from an explicitly selected data source.
- Support opt-in and opt-out, with deduplication to avoid repeated alerts.
- Respect platform notification permission and runtime limitations.

## Explicit non-goals
- Do not send notifications without user consent.
- Do not add background polling that drains battery or repeatedly hits the provider.
- Do not promise delivery while the app is closed unless platform support is implemented and tested.
- Do not add push-notification servers in this PR.

## Acceptance criteria
- [ ] Notifications are disabled by default until the user opts in and grants permission where required.
- [ ] The user can disable notifications from Settings.
- [ ] A single release event does not produce duplicate alerts.
- [ ] Unsupported platform states are communicated accurately.
- [ ] Tests cover consent state, deduplication, and permission denial.

## Dependencies and coordination
Depends on a verified release-schedule/new-episode data source and the Settings page. Decide platform-specific delivery constraints before implementation.

## Work constraints
- Inspect current data ownership, platform capabilities, open PRs, and relevant provider documentation.
- Treat user activity, account credentials, and viewing history as sensitive data.
- Do not introduce a remote service, background process, or permission without an explicit product/security design.
- Add tests for offline and failure states, not only the happy path.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No runtime implementation is included.
