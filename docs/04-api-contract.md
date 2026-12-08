# 04 — API contract

Source of truth: `api/openapi.json` (126 paths, 140 operations, OpenAPI 3.1 via `nestjs-zod`
cleanup in `api/src/main.ts`). Swagger UI at `/docs` when `API_DOCS_PUBLIC` allows (non-production
by default). This document records the conventions and the endpoint catalogue; per-field schemas
live in the spec and in each module's `*.dto.ts`.

## Conventions

| Topic | Rule |
|---|---|
| Base | REST/JSON over HTTPS. Prod: `https://api.bocardo.in`; local `:4000`; staging: Render URL |
| Auth | `Authorization: Bearer <Supabase JWT>` on everything except `@Public()` routes (health, app-config, public deletion request, webhooks with their own secrets, auth entry points). Verified locally against project JWKS; claims carry `app_roles`/`admin_role` (see [09](09-security-compliance.md)) |
| Admin authz | Console endpoints declare one permission (`@Can('orders.refund')`); the guard re-reads the admin role from DB (30 s cache) so revocation applies ≤1 min, and `GET /admin/access` serves the same matrix to the UI |
| Money | Integer **paise** in every price/fee field (`*_paise`). Never float rupees |
| Errors | Single envelope from `AppError` (`common/errors/`): stable machine `code` the apps switch on (e.g. `CART_INVALID`, `QUOTE_EXPIRED`, `RESTAURANT_CLOSED`, `ORDER_STATE_CHANGED`) + human message. Validation via Zod DTOs (`ZodValidationPipe`) |
| Idempotency | `Idempotency-Key` header on money/state mutations; stored response replayed for 24 h (`common/idempotency/`) |
| Request IDs | `x-request-id` generated per request and echoed on responses |
| Quotes | `POST /orders/quote` precedes placement; quote is server-priced, 5-min, single-use (Redis) |
| Versioning | No `/v1` prefix; contract version `1.0.0` in spec info. Breaking change ⇒ regenerate all clients, ship clients after/with API (blue-green runs two versions safely — see [deployment-vps.md](deployment-vps.md)) |
| Docs in prod | Swagger off by default in production (`API_DOCS_PUBLIC`) |

## Code generation (Orval)

Never hand-edit `src/core/api/generated/**` in any client. After any API change:

```bash
cd api && pnpm openapi        # nest build && OPENAPI_ONLY=1 node dist/main.js → openapi.json
cd ../<each consumer> && pnpm gen:api && pnpm typecheck
```

Per-app tag filters (`orval.config.ts`) — each client only gets what it uses:

| Consumer | Tags generated |
|---|---|
| customer-app | users, addresses, zones, catalog, promotions, orders, payments, feedback, calls, consent |
| restaurant-app | users, partner, feedback, calls, consent |
| rider-app | users, rider, feedback, calls, consent |
| admin-panel | admin, users, health, consent |

Shared generated-client plumbing per app: `src/core/api/http-client.ts` (Orval mutator — auth header,
base URL) and `src/core/api/api-error.ts` (maps error envelope to thrown errors).

## Endpoint catalogue (140 operations by tag)

Tags: admin 52 · partner 25 · rider 18 · calls 8 · users 7 · orders 7 · `catalog` 4 · addresses 4 ·
Maps 3 · feedback 3 · health 2 · auth 2 · consent 2 · zones 1 · promotions 1 · payments 1.
Paths below are grouped by surface; the spec carries parameters/schemas.

### Health & platform

```
GET  /health                         liveness (process up)
GET  /health/ready                   readiness (503 if DB down; cache reported degraded, never fatal)
GET  /app-config/{app}               remote config for an app (min version, feature flags…)
POST /auth/otp-ticket                human-verified OTP ticket (App Check/Turnstile gated)
POST /auth/firebase-phone            Firebase phone token → Supabase session
GET|POST /consent                    read/write analytics consent
POST /public/deletion-request        unauthenticated DPDP deletion request intake
POST /internal/jobs/:name            QStash delayed-job callback (signature-verified; internal)
POST /webhooks/razorpay              payment/refund events (HMAC-verified, deduped)
POST /webhooks/auth/send-sms         Supabase Send-SMS hook (HMAC-verified, ticket-gated)
POST /webhooks/telephony/:provider   legacy PSTN call-status callbacks
```

### Customer (users / addresses / zones / catalog / promotions / orders / payments / feedback)

```
GET|PATCH|DELETE /me                 profile (DELETE = account deletion request flow)
POST /me/devices · DELETE /me/devices/{token}   FCM token registration
GET|POST /addresses · PATCH|DELETE /addresses/{id}
GET  /serviceability                 zone coverage for a point
GET  /home-feed · GET /restaurants · GET /restaurants/{id} · GET /search
GET  /coupons                        applicable coupons
POST /orders/quote                   server quote (re-prices cart; 5-min single-use)
GET|POST /orders · GET /orders/{id}
POST /orders/{id}/cancel · POST /orders/{id}/rating
POST /orders/{id}/payment-session    Razorpay session for a pending order
GET  /orders/{id}/tracking           live rider position + order state for tracking UI
POST /payments/verify                client payment verification (signature-checked)
GET|POST /support/tickets            support tickets (feedback tag)
```

### Restaurant partner

```
GET  /partner/application · POST /partner/apply · POST /partner/restaurants/{rid}/resubmit
GET  /partner/restaurants · GET|PATCH /partner/restaurants/{rid}
POST .../{rid}/open · POST .../{rid}/busy · PUT .../{rid}/hours · POST .../{rid}/heartbeat
GET  /partner/restaurants/{rid}/menu
POST .../menu/categories · PATCH .../menu/categories/{cid}
POST .../menu/items · PATCH .../menu/items/{iid} · PUT .../menu/items/{iid}/options · POST .../menu/stock
GET  .../{rid}/orders · GET .../orders/{oid}
POST .../orders/{oid}/accept · /reject · /ready · /cancel · /extend-prep
GET  .../{rid}/earnings
```

### Rider

```
POST /rider/apply · POST /rider/resubmit · GET /rider/me
POST /rider/online · POST /rider/offline · POST /rider/location (batched GPS)
POST /rider/sos
GET  /rider/offers/current · POST /rider/offers/{id}/accept · POST /rider/offers/{id}/reject
GET  /rider/orders · GET /rider/orders/active
POST /rider/orders/{id}/arrived-restaurant · /picked-up · /arrived-drop · /deliver · /undeliverable
GET  /rider/earnings
```

### Calling (in-app WebRTC + legacy bridge)

```
POST /orders/{id}/voip-calls         start call (policy-checked; rings callee devices)
POST /orders/{id}/calls              legacy masked PSTN call (USE_IN_APP_CALLING when provider=none)
GET  /calls/incoming                 polling fallback for missed realtime rings
GET  /calls/{id}                     call state + ICE/TURN credentials
POST /calls/{id}/offer · /answer · /decline · /end   SDP exchange & lifecycle
```

### Maps

```
GET /maps/autocomplete · GET /maps/place-details · GET /maps/reverse-geocode
```

Server-side Google calls are cached (routes 12 h, reverse geocode 24 h) and capped per SKU-day;
past a cap the API degrades to Mapbox/haversine. See `modules/maps` and `infra/geo`.

### Admin console (`/admin/*`, 52 operations, every mutation audit-logged)

```
GET  /admin/access                   live permission matrix for the signed-in admin
GET  /admin/overview · /admin/analytics (+ /customers /operations /partners)
GET  /admin/app-errors · /admin/product-analytics     Sentry / PostHog rollups for the console
GET  /admin/live-map · /admin/approvals
GET  /admin/orders · GET /admin/orders/{id} · POST .../cancel · /reassign · /refund
GET|POST /admin/cities · PATCH|DELETE /admin/cities/{id}
GET|POST /admin/zones · PATCH|DELETE /admin/zones/{id}
GET|POST /admin/coupons · PATCH /admin/coupons/{id}
GET  /admin/restaurants (+ /{id}, /{id}/documents) · POST .../status · PATCH .../terms
GET  /admin/riders (+ /{id}, /{id}/documents) · POST .../kyc · POST .../cash-deposit
GET  /admin/users · POST /admin/users/{id}/block
GET  /admin/tickets · PATCH /admin/tickets/{id}
GET  /admin/payouts · POST /admin/payouts/run · POST /admin/payouts/{id}/mark-paid
GET  /admin/audit-logs
GET|POST /admin/admins · POST /admin/admins/invite
GET  /admin/app-config · PUT /admin/app-config/{key}
GET  /admin/data/tables · .../rows · .../export   (super_admin; secret-looking columns redacted)
```

## Making a contract change (checklist)

1. Change DTO + controller/service (Zod schemas drive the spec via `nestjs-zod`).
2. `pnpm openapi` in `api/`; commit the regenerated `openapi.json`.
3. `pnpm gen:api` in **every** consumer whose tags include the change; `pnpm typecheck` each.
4. Add/extend unit tests ([10](10-testing-qa.md)); pure rules in `domain/` with specs.
5. If the change alters lifecycle/money semantics, update
   [order-state-machine.md](order-state-machine.md) / [edge-cases.md](edge-cases.md) and this catalogue.
6. Deploy order: expand-compatible API first (blue-green overlap is safe), then clients
   ([12 — Releases](12-release-management.md)).
