# Add local personalized anime recommendations

## Goal
Recommend anime using the user's own local Favorites, Watchlist, and viewing history, with transparent and explainable signals.

## User benefit
Makes discovery more relevant without requiring an account or uploading personal viewing activity.

## Proposed scope
- Define a small local recommendation model using available genres and user library/activity signals.
- Exclude titles already completed or already present in relevant user lists where appropriate.
- Provide a clear way to refresh or dismiss recommendations.
- Keep all profile inputs on-device in the first iteration.

## Explicit non-goals
- Do not upload watch history or library data to a remote service.
- Do not describe the feature as machine-learning personalization unless a real model is used.
- Do not recommend titles using fabricated metadata.
- Do not require account registration.

## Acceptance criteria
- [ ] Recommendations are derived only from locally available user activity and verified metadata.
- [ ] Users can understand the main signals behind suggestions at a basic level.
- [ ] No personal viewing data is transmitted by this feature.
- [ ] Sparse history produces a useful empty/onboarding state instead of random results.
- [ ] Tests cover cold start, duplicate filtering, and completed titles.

## Dependencies and coordination
Depends on local personal-library and watched-history foundations, and may use the normalized metadata provider. Keep this independent from the related-anime recommendations PR.

## Work constraints
- Inspect current data ownership, platform capabilities, open PRs, and relevant provider documentation.
- Treat user activity, account credentials, and viewing history as sensitive data.
- Do not introduce a remote service, background process, or permission without an explicit product/security design.
- Add tests for offline and failure states, not only the happy path.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. No runtime implementation is included.
