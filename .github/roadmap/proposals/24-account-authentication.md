# Evaluate optional account authentication and backend choices

## Purpose
Decide whether optional user accounts are worth adding to this client app and, only if approved, define a secure authentication architecture.

## Why this is optional
The current app works locally and has no application-owned backend. Accounts add hosting, security, privacy, recovery, and maintenance responsibilities; they are not required for playback.

## Scope
- Compare maintained authentication/backend options and their operational costs, data location, and terms.
- Define the minimum account lifecycle and security requirements.
- Decide which user data, if any, an account would enable across devices.
- Produce a recommendation and explicit go/no-go decision for implementation.

## Out of scope
No authentication UI, backend deployment, credential storage, data sync, telemetry, or mandatory registration in this proposal.

## Acceptance criteria
The recommendation documents provider choice, cost/ownership, token security, account deletion/recovery, privacy implications, and a clear decision. If no backend is approved, stop without creating an account feature.

## PR type
Planning/architecture only. Authentication implementation requires a separate approved PR.