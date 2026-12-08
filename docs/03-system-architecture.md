# 03 — System architecture (enterprise view)

Companion to the canonical [architecture.md](architecture.md) (runtime patterns, dispatch/tracking/
calling deep dives). This document adds the enterprise frame: C4-style views, principles, decision
log pointers, integration inventory, environments, and the scale-out path. When the two disagree,
[architecture.md](architecture.md) + code win; fix this file.

## System context (C4 Level 1)

```
                         ┌─────────────────────────────────────────────┐
                         │                BOCARDO                       │
  Customer ─────────────►│  customer-app ─┐                            │
  Restaurant staff ─────►│  restaurant-app├─► bocardo-api ─► Supabase  │
  Rider ────────────────►│  rider-app ────┤      │        Postgres     │
  Ops/support/finance ──►│  admin-panel ──┘      │        (Auth, DB)   │
                         └─────────────────────────────────────────────┘
        External systems:  Razorpay (pay/refund) · Firebase/FCM (push, phone OTP)
                           Google Maps Platform (routes/places/geocode) · Upstash (Redis/QStash)
                           Sentry · PostHog · coturn TURN (self-hosted relay)
```

People: customers, restaurant staff (owner/manager/staff roles), riders, and internal operators
across six console roles. The system of record is Supabase Postgres; every business read/write goes
through the NestJS API. Clients touch Supabase directly only for Auth, Realtime broadcast
subscriptions, and Storage uploads (delivery photos, KYC documents).

## Containers (C4 Level 2) — the 5 deployables

| Container | Runtime | Owns | Talks to |
|---|---|---|---|
| `api` (`bocardo-api`) | NestJS 11/Fastify on Node 22, Docker, stateless (N replicas behind Caddy) | All business logic, DB access, `openapi.json`, outbox/jobs/watchdogs | Postgres (Kysely, pooler :6543 in prod), Redis, QStash, FCM, Google/Mapbox geo, Razorpay, Supabase Auth JWKS, Sentry/PostHog |
| `customer-app` | Expo 58 / RN 0.88 dev-or-release build | Cart (on-device), checkout, live tracking, rating | API (generated client), Supabase Auth/Realtime, FCM, Razorpay SDK, WebRTC |
| `restaurant-app` | Expo 58 / RN 0.88 | Order board, menu/stock/hours editing, earnings | API (partner endpoints), Realtime `restaurant:<id>`, FCM, document Storage |
| `rider-app` | Expo 58 / RN 0.88 + background location | Duty/offers/trip, offline GPS queue, delivery proof | API (rider endpoints), Realtime `rider:<id>`/`user:<id>`, FCM, WebRTC |
| `admin-panel` (`bocardo-admin`) | Next.js 16 `output: 'standalone'`, Docker/VPS or Render staging | Ops UI only — **no business logic, no direct DB** | API (admin endpoints), Supabase Auth (Google sign-in), Google Maps JS, Realtime `admin:*` |

Infrastructure containers (VPS): Caddy (only public ports, TLS, blue/green upstream switch) and
coturn (`deploy/compose/turn.compose.yml`, host-networked TURN relay for WebRTC). Managed services:
Supabase, Upstash, Firebase, Razorpay, Google Maps Platform, Sentry, PostHog, GitHub Actions/EAS.

## Internal structure (C4 Level 3 pointers)

- API internals: [06 — Backend development](06-backend-development.md) (20 feature modules +
  `platform/` + `infra/` + `common/` + `config/`).
- Data: [05 — Data model](05-data-model.md) (34 tables, RLS/Realtime authorization).
- Mobile internals: [07 — Mobile apps](07-mobile-apps.md) (`app/` routes → `features/` → `core/` → `ui/`).
- Console internals: [08 — Admin console](08-admin-console.md) (`app/` routes → `features/` views → `core/`).

## Architecture principles (derived from code, enforced by tests/reviews)

1. **Contract-first, apps never share code.** Each app has its own lockfile and generates its typed
   client from `api/openapi.json` (`pnpm gen:api`, Orval). A change in one app never forces a
   redeploy of another. → [ADR-0002](adr/0002-contract-first-generated-clients.md)
2. **Modular monolith, extractable modules.** One deployable API; modules own their tables and talk
   via exported services or outbox events, so dispatch/tracking can be extracted later unchanged.
   → [ADR-0001](adr/0001-modular-monolith.md)
3. **Single writer for order state.** Only `OrderWorkflow.transition()`/`setDispatch()` mutate lifecycle
   (row lock → legality → update + version bump → `order_events` → outbox, one transaction).
4. **Side effects via transactional outbox.** Push, realtime, jobs, refunds, dispatch starts are
   outbox rows written in the business transaction, delivered at-least-once (`FOR UPDATE SKIP
   LOCKED`, backoff, dead-letter after 12 attempts), handlers idempotent.
5. **Server-priced, never client-priced.** Orders are created only from a stored 5-minute quote;
   the quote re-prices from the DB. Money is integer paise; settlement is double-entry.
6. **Self-healing timers.** Every delayed action has a 60 s watchdog (unaccepted/unpaid/stuck
   search/silent rider) — lost QStash/in-process timers cannot strand an order.
7. **Graceful degradation over hard failure.** Redis down → DB fallback; Maps down → haversine;
   Realtime down → polling; missing vendor keys locally → in-memory/log/mock adapters. Production
   refuses those fallbacks at boot.
8. **Privacy & abuse economics by construction.** Phone numbers never leave the API; OTP spend is
   gated by attestation + allowlists + budgets; analytics is consent-gated; audit-log every admin
   mutation.
9. **Geo is the shard key.** City → zone polygon (PostGIS) partitions pricing, surge, rain mode,
   and rider GEO sets from day one.
10. **Copy, don't share, across mobile apps.** Identical structure, independent codebases — slower
    to change three places, but client releases stay decoupled. → [ADR-0004](adr/0004-copy-not-share-mobile-apps.md)

## Key flows (see architecture.md for full detail)

- **Order placement:** quote → place (idempotency key) → `PLACED`/`PAYMENT_PENDING` → payment
  verify/webhook (deduped by event id) → restaurant accept (prep time) → delayed dispatch start.
- **Dispatch:** Redis GEO idle riders near restaurant → filters (KYC, fresh GPS, COD cash limit) →
  road ETA (Google Matrix, cached) → weighted score → 30 s offer under lock → widening retries →
  `FAILED` + ops alert; watchdogs re-kick stuck searches.
- **Tracking:** rider batches GPS (adaptive 30 s/10 s profiles, offline queue) → Redis hot position
  + GEO → Realtime `order:<id>` → Postgres breadcrumb every 30 s; spoof/jump rejection.
- **Calling:** policy check → `call_logs` row → Realtime `user:<id>`/`restaurant:<id>` + data-only
  high-priority FCM → SDP offer/answer over API → peer media (DTLS-SRTP) or coturn relay with
  short-lived HMAC credentials. Legacy PSTN bridge (Exotel/Twilio) behind `TELEPHONY_PROVIDER`.
- **Money:** capture verify → ledger settlement on `DELIVERED` (sums to zero) → payout runs;
  refunds: row first, money movement via outbox with retries (max 8 attempts, then failed).

## Integration inventory

| Integration | Used by | Config (names only) | Fallback |
|---|---|---|---|
| Supabase Postgres + PostGIS/pg_trgm/pg_cron | API | `DATABASE_URL` (pooler :6543 prod) | none — system of record |
| Supabase Auth (+ custom access-token hook, Send-SMS hook, Google provider) | All clients + API JWKS verify | `SUPABASE_URL`, service-role key (API only), anon key (clients) | local stack test OTPs |
| Firebase Auth (phone) + App Check + FCM | Mobile apps, API push | `FIREBASE_SERVICE_ACCOUNT_*`, per-app `google-services.json`, `EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN` | log push sender locally |
| Upstash Redis | API (cache, GEO, locks, rate limits, idempotency) | `UPSTASH_REDIS_REST_URL/TOKEN` | in-memory KV (dev only) |
| Upstash QStash | API delayed jobs → `POST /internal/jobs/:name` | `QSTASH_TOKEN`, signing keys | in-process timers + watchdogs |
| Google Maps Platform (default geo) | API routes/matrix/places/geocode; apps native Maps SDK; console JS API | `GOOGLE_MAPS_API_KEY` (server, IP-restricted), `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` (Android), `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (console) | Mapbox → haversine; per-SKU daily caps |
| Mapbox | Legacy geo fallback, autocomplete overflow | `MAPBOX_ACCESS_TOKEN` | haversine straight-line |
| Razorpay | API payments/refunds/webhook | `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET` | mock provider (dev only) |
| MSG91 / Twilio SMS (+ DLT templates) | API OTP send path | `SMS_PROVIDER`, `MSG91_*`, `DLT_*`, `TWILIO_*` | log sender + dev webhook (never prod) |
| Exotel / Twilio telephony (legacy) | API masked calling | `TELEPHONY_PROVIDER`, `EXOTEL_*`, `TWILIO_*` | `none` = WebRTC only (`USE_IN_APP_CALLING`) |
| coturn (self-hosted) | WebRTC relay | `TURN_URLS`, `TURN_SECRET` (shared with `turn.env`) | peer-to-peer only |
| Sentry | All 5 apps (api, admin, 3 mobile projects) | `SENTRY_DSN*` / `EXPO_PUBLIC_SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | no-op without DSN |
| PostHog | Server business events + app/console product events | `POSTHOG_API_KEY/PROJECT_KEY`, personal key for console queries | no-op without key; consent-gated |

Secrets live only in `api/.env` / host `api.env`, GitHub secrets/vars, EAS env, or Supabase
dashboard hooks — full matrix in [11 — DevOps](11-devops-cicd-environments.md#secrets-matrix-names-only)
and [runbook.md](runbook.md#environments--secrets).

## Environments

| Env | Shape | Use |
|---|---|---|
| Local | Supabase CLI stack + `pnpm dev` per component, mock/log adapters | Development (see [02](02-onboarding-local-development.md)) |
| Staging/preview | [`render.yaml`](../render.yaml) blueprint: `bocardo-api` + `bocardo-admin`, **development fallbacks on** | Previews only — comments in the file forbid real users |
| Production | Single VPS: Caddy + blue/green API (+ admin, + coturn), managed Supabase/Upstash/Firebase/Razorpay | Real users; strict prod config (no fallbacks) |

## Scale-out path (from architecture.md)

Stateless API behind `/health/ready` → N replicas per colour; Supabase pooler for connections;
read replica for console analytics; partition `orders` (monthly) and `rider_location_pings`
(daily) when volume justifies; extract dispatch+tracking fed by the same outbox; external search
(Typesense/Meilisearch) fed from outbox when pg_trgm saturates. Horizontal VPS scale-out procedure:
[deployment-vps.md §8](deployment-vps.md#8-scaling).

## Decisions log

Load-bearing choices have short ADRs in [docs/adr/](adr/README.md): modular monolith, contract-first
clients, outbox + single state-machine writer, copy-not-share mobile apps, and API-only data access
with Supabase reserved for Auth/Realtime/Storage.
