# 06 — Backend development (`api/`)

NestJS 11 on Fastify 5, modular monolith. Owns the database (`supabase/`), the API contract
(`openapi.json`), and all business rules. Canonical deep dive: [architecture.md](architecture.md);
conventions: [04 — API contract](04-api-contract.md). Run/test commands:
[`api/README.md`](../api/README.md).

```bash
cd api
npx supabase start && npx supabase db reset   # local Postgres/Auth/Realtime + seed
cp .env.example .env                          # SUPABASE_SERVICE_ROLE_KEY from `npx supabase status`
pnpm install
pnpm dev                                      # :4000, Swagger at /docs
pnpm test · pnpm typecheck · pnpm lint        # gates (#10)
pnpm openapi                                  # regenerate contract after DTO changes
pnpm db:types                                 # diff generated DB types
```

## Source layout

```
src/
  main.ts, app.module.ts        bootstrap (Fastify, CORS, Swagger/OpenAPI export, shutdown hooks)
  instrument.ts                 Sentry init (no-op without DSN)
  config/                       env.ts — Zod-validated env; config.module.ts
  common/
    auth/                       auth.guard.ts (global), token-verifier.ts (JWKS), decorators.ts
                                (@Public, @Can…), permissions.ts (RBAC matrix), auth-user.ts
    errors/                     app-error.ts (AppError codes), http-exception.filter.ts (envelope)
    http/                       openapi.ts (spec tidy/repair), request-context.ts, schemas.ts
    idempotency/                interceptor + @Idempotent decorator (24 h replay)
    rate-limit/                 rate-limit.guard.ts (+ spec)
    utils/                      geo.ts, money.ts, opening-hours.ts, codes.ts (+ specs where pure)
  infra/                        adapters behind interfaces (see below)
  platform/                     outbox (service/processor/registry), notifications, audit, analytics
  modules/                      20 feature modules (table below)
test/                           jest-e2e.json + order-lifecycle.e2e-spec.ts
supabase/                       config.toml · migrations/ (10) · seed.sql
Dockerfile                      multi-stage node:22-alpine, non-root, HEALTHCHECK /health
```

Global wiring (`app.module.ts`): `AuthGuard` as `APP_GUARD`, `ZodValidationPipe` as `APP_PIPE`,
`ZodSerializerInterceptor` as interceptor, `ScheduleModule` for cron handlers.
`main.ts`: `x-request-id` echo, CORS from `CORS_ORIGINS`, raw-body capture (webhook HMAC),
graceful shutdown hooks, OpenAPI export mode (`OPENAPI_ONLY=1`), Swagger at `/docs` when public.

## Feature modules (20)

Controllers stay thin; services hold logic; pure rules live in `domain/` files with unit tests;
side effects go through the outbox; every failure is an `AppError` with a stable `code`.

| Module | Files | Responsibility (key entry points) |
|---|---:|---|
| `health` | 2 | `/health` liveness, `/health/ready` readiness (DB required, cache degraded-ok) |
| `users` | 6 | `/me`, devices, Firebase-phone exchange, deletion, release publishing secret |
| `otp` | 6 | OTP tickets/rules/budget breaker, Send-SMS hook handler (`otp-rules.ts`, `otp.service.ts`) |
| `addresses` | 4 | CRUD for saved addresses |
| `zones` | 3 | Serviceability (`st_covers`), city/zone reads |
| `catalog` | 12 | Home feed, nearby (geohash-cell cache), search (pg_trgm), menu reads, popularity/recommendation scoring, availability |
| `promotions` | 3 | Coupons list + race-safe redemption |
| `pricing` | 2 | Pure calculator: zone fees, surge/rain, free-delivery (`pricing.calculator.ts` + spec) |
| `orders` | 15 | Quote → place → `OrderWorkflow` state machine, tracking reads, timeout jobs + watchdog |
| `payments` | 4 | Razorpay verify/webhook capture (deduped), refunds service (outbox, 8 retries) |
| `dispatch` | 8 | Scoring (pure domain), rider pool (Redis GEO), sequential offers, stale-rider/stuck-search watchdogs |
| `riders` | 8 | Onboarding/KYC, duty, batched GPS ingestion + plausibility, trip actions (OTP delivery), SOS, COD cash |
| `partner` | 7 | Restaurant onboarding, order board actions, menu/stock, hours/busy, heartbeat, access roles |
| `finance` | 5 | Double-entry ledger on delivery, settlement (pure, sums to zero), payout runs |
| `feedback` | 4 | Ratings (delivered-only, unique), support tickets |
| `calls` | 10 | Call policy (pure + spec), VoIP signalling/ICE (TURN HMAC), legacy PSTN bridge, call logs |
| `maps` | 5 | Autocomplete/place-details/reverse-geocode proxy with session tokens + daily caps |
| `admin` | 19 | Console API: overview/analytics/insights, orders, geo, approvals, data explorer, telemetry views — all mutations audit-logged |
| `telemetry` | 5 | Consent records/state, server business events to PostHog (`business-events.service`) |
| `tracking` | 1 | Realtime topic keys shared by publishers/subscribers |

Plus `platform/` (outbox processor with backoff/dead-letter, notifications service, audit service,
analytics, app-config service) and `infra/` adapters:

| Adapter seam | Interface → implementations |
|---|---|
| KV cache/locks | `kv-store.ts` → Upstash REST / in-memory (dev) |
| Jobs | `jobs.ts` → QStash scheduler / local in-process timers (dev) |
| Push | `push-sender.ts` → FCM / log-only (dev) |
| Geo | `geo-provider.ts` → Google (default) / Mapbox / haversine, wrapped by caching provider with budget guard (`maps-guard.ts`) |
| Payments | `payment-provider.ts` → Razorpay / mock (dev) |
| SMS | `sms-sender.ts` → MSG91 / Twilio / log |
| Telephony | `telephony-provider.ts` → Exotel / Twilio / direct (dev) / none (WebRTC default) |
| Realtime | `realtime-publisher.ts` (4 s timeout, never wedges outbox) |
| Storage | `storage.service.ts` (Supabase Storage: proofs, documents) |
| DB | `database.ts` (Kysely + `pg` pool; `DATABASE_POOL_MAX`, default 10) |

Rule: production (`NODE_ENV=production` without `ALLOW_DEV_FALLBACKS`) **refuses to boot** with any
fallback/mock/direct/log adapter — `config/env.ts` enforces this (see
[09](09-security-compliance.md#fail-fast-configuration)).

## Configuration

`src/config/env.ts` (308 lines) parses every variable with Zod; invalid prod config fails boot with
named errors ("`Invalid environment configuration: RAZORPAY_KEY_ID: required in production`").
Strict booleans (`envBoolean`: the string `"false"` is false — `z.coerce.boolean()` is unsafe for
env). Highlights: `PORT` (4000), `API_PUBLIC_URL` (QStash callbacks), `CORS_ORIGINS`,
`APP_SECRET` (≥16 chars; derives delivery OTPs — rotating it changes in-flight OTPs),
`DEPLOY_SECRET` (≠ APP_SECRET), `DATABASE_URL` + pool size, `GEO_PROVIDER=google|mapbox`,
`MAPS_ROUTING_TIER=essentials|pro|enterprise`, per-SKU daily caps (`MAPS_DAILY_*`),
`TELEPHONY_PROVIDER=none|exotel|twilio|direct`, `SMS_PROVIDER=msg91|twilio|log`,
`OTP_HUMAN_CHECK=required|optional` (required in prod), TURN settings, Sentry/PostHog keys.
Catalogue with comments: `api/.env.example`. Remote runtime config (dispatch tuning, surge, OTP
budgets, proof-photo flag, min app version) lives in the `app_config` table, editable from the
console and picked up within 60 s — code defaults are only fallbacks.

## Cross-cutting mechanics you must reuse

- **State changes:** only `OrderWorkflow.transition()`/`setDispatch()` — never update `orders`
  lifecycle columns elsewhere. See [order-state-machine.md](order-state-machine.md).
- **Side effects:** write an outbox row in the business transaction; register a handler in
  `platform/outbox/outbox.registry.ts`; handlers must be idempotent (at-least-once delivery,
  `FOR UPDATE SKIP LOCKED` claiming, exponential backoff, dead-letter after 12 attempts).
- **Money mutations:** accept `Idempotency-Key`; replays return the stored response for 24 h.
- **Delayed work:** schedule via QStash job scheduler (names in `infra/jobs/jobs.controller.ts`
  `/internal/jobs/:name`); always pair with a watchdog sweep (`orders.jobs#watchdog`,
  `dispatch.handlers` `@Cron` sweeps under Redis locks).
- **AuthZ:** `@Public()` only for truly public routes; role helpers for customer/partner/rider
  ownership checks (`restaurant-access.service`); `@Can('<permission>')` for admin
  ([permissions.ts](../api/src/common/auth/permissions.ts) is the matrix source).
- **Errors:** throw `AppError` with a stable `code`; apps switch on `code`, never on message text.
- **Webhooks:** verify HMAC first (Razorpay, Standard Webhooks for Supabase hook, telephony token),
  dedupe by event id (`webhook_events`), then act idempotently.

## How to add a feature (worked pattern)

1. **Domain rule first** if pure (pricing/scoring/policy/state): add under the module's `domain/`
   with a `*.spec.ts` (31 existing specs are the style guide — see [10](10-testing-qa.md)).
2. **Schema** if needed: new migration following expand→contract ([05](05-data-model.md#migration-policy));
   update `db.types.ts` (diff with `pnpm db:types`).
3. **DTOs** (Zod, `*.dto.ts`) → service → thin controller with tags/decorators; ownership/permission
   checks in service or guard.
4. **Side effects** via outbox events + registered idempotent handler.
5. **Contract:** `pnpm openapi`, commit `openapi.json`, `pnpm gen:api` in affected apps, typecheck.
6. **Verify:** `pnpm typecheck && pnpm lint && pnpm test` (+ e2e for lifecycle changes), manual
   smoke against local stack, docs update ([04](04-api-contract.md#making-a-contract-change-checklist)).

## Health & operations surface

`GET /health` (liveness), `GET /health/ready` (readiness: DB `ok|down` → 503 on down; cache
`ok|degraded` never fatal; OTP plumbing deliberately unreported publicly). Every response carries
`X-Bocardo-Release` on the VPS. Operations: [13 — Observability](13-observability-operations.md),
[runbook.md](runbook.md).
