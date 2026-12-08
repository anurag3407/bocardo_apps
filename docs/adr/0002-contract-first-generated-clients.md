# ADR-0002 — Contract-first API with generated clients

**Status:** Accepted

## Context

Four clients (3 mobile + console) each live in independent repositories/packages with separate
release trains. Hand-written clients drift from the server silently.

## Decision

`api/openapi.json` (generated from Zod DTOs via `pnpm openapi`) is the contract. Every client
generates its typed TanStack Query client with Orval (`pnpm gen:api`), filtered to the tags it
uses, with a shared `http-client.ts` mutator. Generated output is never hand-edited.

## Consequences

- Contract changes surface as type errors in all consumers at build time.
- CI/regeneration discipline required: API PRs must commit the regenerated spec; client PRs
  regenerate before typechecking.
- Deploy order: expand-compatible API first, then clients ([12 — Releases](../12-release-management.md)).

## Alternatives considered

Hand-maintained SDK package (rejected: couples all release trains); shared monorepo packages
(rejected: violates per-app independence, ADR-0004).
