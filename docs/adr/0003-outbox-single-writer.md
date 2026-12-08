# ADR-0003 — Transactional outbox; single order-state writer

**Status:** Accepted

## Context

Order placement must atomically update state, charge/queue money effects, notify three parties,
schedule timers, and start dispatch — across crashes, duplicate webhooks, and multi-replica
deploys. Ad-hoc "update then call provider" code loses events and double-executes.

## Decision

- **Single writer:** only `OrderWorkflow.transition()`/`setDispatch()` change lifecycle
  (row lock → legality check → update + `version` bump → `order_events` row → outbox row, one tx).
- **Transactional outbox:** every side effect (push, realtime, jobs, refunds, dispatch starts,
  analytics) is an `outbox` row written in the business transaction, delivered at-least-once by a
  poller (`FOR UPDATE SKIP LOCKED`, backoff, dead-letter after 12 attempts); handlers idempotent.
- **Watchdogs:** 60 s sweeps re-kick any timer whose job was lost.

## Consequences

- Blue/green overlap is safe: old+new replicas share outbox/job work instead of duplicating it.
- Debugging = inspecting `order_events` + `outbox` rows; retries are automatic.
- Authors must route new side effects through the outbox and make handlers idempotent
  ([06 — Backend](../06-backend-development.md#cross-cutting-mechanics-you-must-reuse)).

## Alternatives considered

Direct provider calls in services (rejected: partial-failure windows); pub/sub broker as system
of record (rejected: ordering/atomicity with Postgres writes hard to reason about).
