# Add navigation history and Android Back handling

## Goal
Give the app a predictable in-app navigation stack and handle Android system Back according to the current screen.

## User benefit
Users can return to the previous anime, search, browse, or watch context instead of being sent to an unrelated default screen or closing the app unexpectedly.

## Proposed scope
- Define explicit push, replace, and back navigation behavior for existing views.
- Integrate Android system Back with the app navigation state.
- Preserve relevant screen context such as the search query and browse page when navigating back.
- Ensure player and temporary resources are cleaned up when leaving a watch view.

## Explicit non-goals
- Do not introduce URL routing or deep links; those are tracked separately.
- Do not redesign navigation visuals.
- Do not change playback or progress persistence semantics.

## Acceptance criteria
- [ ] Back returns to the actual previous in-app destination.
- [ ] Android system Back follows the same navigation rules and exits only from the root state according to platform conventions.
- [ ] Repeated navigation does not create duplicate or invalid history entries.
- [ ] Watch-view cleanup and progress saving remain correct.
- [ ] Tests cover nested navigation and root behavior.

## Dependencies and coordination
Can be implemented before URL synchronization. Coordinate with the separate deep-link routing PR so both use one navigation state model.

## Work constraints
- Inspect current `main`, open PRs, relevant issues, and existing code before implementation.
- Keep this task on its own branch and do not include unrelated changes.
- Add regression tests for the behavior owned by this PR and report only checks actually run.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. This document describes the intended work; it does not implement the feature or change runtime behavior.
