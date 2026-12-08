# Architecture Decision Records

Short records of load-bearing decisions, derived from the code and docs as they stand. Format:
context → decision → consequences. Supersede by adding a new ADR, never by rewriting history.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-modular-monolith.md) | One NestJS modular monolith; modules extractable via services/outbox | Accepted |
| [0002](0002-contract-first-generated-clients.md) | `openapi.json` is the contract; every client generates its typed client with Orval | Accepted |
| [0003](0003-outbox-single-writer.md) | Transactional outbox for side effects; `OrderWorkflow` is the only order-state writer | Accepted |
| [0004](0004-copy-not-share-mobile-apps.md) | Three mobile apps copy `core/` structure instead of sharing a package | Accepted |
| [0005](0005-api-only-data-access.md) | All business data via API; Supabase reserved for Auth/Realtime/Storage; client table grants revoked | Accepted (migration 0007) |
