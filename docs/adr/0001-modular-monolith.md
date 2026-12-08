# ADR-0001 — Modular monolith API

**Status:** Accepted

## Context

The backend must coordinate orders, payments, dispatch, tracking, finance, and admin ops with
strong consistency (money, lifecycle) at startup-team scale, without premature service boundaries.

## Decision

Ship one deployable NestJS/Fastify application (`api/`). Feature modules under `src/modules/*`
(20) own their tables and logic; cross-module communication uses exported services or outbox
events. Shared plumbing lives in `platform/` (outbox, notifications, audit) and `infra/`
(adapter interfaces: KV, jobs, push, geo, payments, SMS, telephony, realtime, storage).

## Consequences

- Atomic cross-module transactions (quotes, orders, ledger) stay simple in Postgres.
- Any module (dispatch, tracking) can be extracted into its own service later by consuming the
  same outbox topics — clients see no change.
- One release train for the API; mitigated by blue-green deploys and strict prod config gates.

## Alternatives considered

Microservices from day one (rejected: distributed-transaction cost for money/order flows);
single-file app (rejected: unmaintainable at 20 bounded contexts).
