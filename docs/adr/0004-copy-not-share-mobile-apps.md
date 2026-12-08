# ADR-0004 — Mobile apps copy structure instead of sharing code

**Status:** Accepted

## Context

The three Expo apps share auth, API plumbing, maps, calls, telemetry, and UI primitives — but
have different features, release cadences, and store identities. A shared package would couple
their builds and versioning.

## Decision

Each app is a fully independent package (own lockfile/env/native config) with the same internal
layout (`app/` → `features/` → `core/` → `ui/`), copied per app. Cross-app consistency is kept
by the generated API contract (ADR-0002) and by convention, not by a shared dependency.

## Consequences

- A fix in shared behaviour (e.g. consent sheet, call engine) lands three times — accepted cost,
  visible in git history as parallel changes.
- No app can break another's build; EAS/CI pipelines stay per-app.
- Revisit if a fourth client appears or triplicated changes start causing drift defects.

## Alternatives considered

Shared npm package / monorepo workspace (rejected for now: release coupling, Expo config friction);
single multi-target app (rejected: different permissions/flows per role, store-listing identities).
