# 01 — Product overview & requirements

## Purpose

Bocardo is a food-delivery platform connecting three sides of a marketplace: customers who order,
restaurants that prepare food, and riders (delivery partners) who transport it — coordinated by an
operations team through an admin console. This document is the product-level requirements baseline:
what the system does, for whom, and what is explicitly out of scope. Functional depth lives in
[architecture.md](architecture.md), [order-state-machine.md](order-state-machine.md), and
[edge-cases.md](edge-cases.md).

## Actors

| Actor | Interface | Identity | Core job |
|---|---|---|---|
| Customer | `customer-app` | Phone OTP (Firebase Phone Auth → Supabase session) | Discover restaurants, order, pay (COD/Razorpay), track, rate, support |
| Restaurant partner | `restaurant-app` | Phone OTP; restaurant membership roles (owner/manager/staff) | Receive & fulfil orders, manage menu/stock/hours, earnings |
| Rider (delivery partner) | `rider-app` | Phone OTP + KYC approval | Go on duty, accept offers, run trips, collect COD, prove delivery |
| Operations / support / finance | `admin-panel` | Google sign-in (invited admins only) or email/password locally; 6 RBAC roles | Live ops, approvals, orders, zones/pricing, coupons, payouts, tickets, audit, settings |
| System | `api` | — | Pricing quotes, payments/refunds, dispatch matching, tracking, notifications, settlement ledger |

A single person may hold several roles (`profiles.roles` is an array); the API authorizes per
request from the JWT (`app_roles` / `admin_role` claims stamped by the Supabase access-token hook).
See [09 — Security](09-security-compliance.md) and [05 — Data model](05-data-model.md).

## Scope

### In scope (implemented)

- **Discovery & ordering:** nearby restaurants (zones/serviceability), search, home feed,
  restaurant/menu browsing with variants and add-on groups, cart, coupons, tips, server-quoted
  pricing, COD and Razorpay online payment.
- **Fulfilment:** restaurant order board with ringing alerts, accept/reject with prep time,
  ready/extend-prep, busy mode, opening hours; rider duty toggle, sequential dispatch offers,
  background GPS tracking, trip flow with delivery OTP and optional doorstep photo proof, SOS,
  undeliverable handling.
- **Money:** integer-paise pricing (zone fees, surge, rain mode, free-delivery threshold),
  double-entry settlement ledger on delivery, COD cash tracking per rider, weekly payout runs,
  refunds with outbox retries.
- **Communication without PII exposure:** in-app WebRTC voice calls (masked numbers), push (FCM),
  Supabase Realtime private channels with polling fallback, support tickets, ratings.
- **Onboarding & compliance ops:** restaurant application (FSSAI/PAN/GST/banking) and rider KYC
  (Aadhaar/PAN/licence/RC/banking) with an admin approvals inbox (24 h SLA).
- **Platform:** consent-gated telemetry (Sentry/PostHog), admin data explorer with redaction,
  remote app config (including forced-update `min_app_version`), health/readiness probes.

### Out of scope (not implemented — do not assume)

- Customer website ordering (the API supports web OTP tickets via Turnstile, but no storefront ships).
- Multi-city rollout is modelled (cities/zones) but seeded/demo data is single-city flavour.
- Automatic payouts to bank accounts — the console runs a payout cycle and marks it paid after an
  external transfer; settlement ledger is internal bookkeeping.
- Native iOS release pipeline parity: EAS profiles exist for iOS, but the automated release
  workflow publishes Android APKs (see [12 — Releases](12-release-management.md)).
- PostgREST client access: apps use Supabase only for Auth, Realtime, and Storage — all reads/writes
  go through the API (enforced since migration `00000007` revoked client grants).

## Core user journeys

### Customer places and receives an order

1. Sign in by phone OTP → pick delivery address (must fall inside a zone polygon and the
   restaurant's delivery radius) → browse home feed / search → open restaurant.
2. Build cart (variants, add-ons per group min/max, veg filter) → apply coupon → **server quote**
   re-prices from the DB (stock, fees, surge, coupon) and issues a 5-minute single-use quote.
3. Place order from the quote (COD, or Razorpay session → verify/webhook capture) → order enters
   the state machine at `PLACED` (COD) or `PAYMENT_PENDING → PLACED` (online).
4. Restaurant accepts with prep time → dispatch starts at `prep − 10 min` → rider offer/accept →
   pickup → live tracking on `order:<id>` → rider enters delivery OTP at the door → `DELIVERED`,
   ledger settlement posts, COD cash (if any) credited to the rider.
5. Customer rates the order and can raise a support ticket.

Canonical detail: [order-state-machine.md](order-state-machine.md) and
[architecture.md § Patterns](architecture.md#patterns-that-make-it-scale).

### Restaurant fulfils orders

Apply + document upload → admin approval → configure menu/hours → live board rings on new orders
(3-minute accept timeout, auto-busy after repeated misses) → accept with prep time → mark ready →
earnings view. See [`restaurant-app/README.md`](../restaurant-app/README.md) and
[07 — Mobile apps](07-mobile-apps.md#restaurant-app--bocardo-partner).

### Rider delivers

Apply + KYC → admin approval → duty on (battery/autostart setup on OEM Android) → background GPS →
30-second dispatch offers → trip steps (navigate → arrived → picked up → arrived at drop → OTP
delivery, photo proof when required) → earnings/history, COD cash deposit recorded by finance.

### Operations runs the network

Console overview KPIs → live map/alerts (no-rider, silent rider, SOS) → approvals inbox → order
interventions (cancel/reassign/refund) → zone pricing/surge/rain changes → config tuning (picked up
within 60 s) → payout cycle → audit log review. See [08 — Admin console](08-admin-console.md).

## Business rules (summary — code is authoritative)

| Rule | Value / behaviour | Where |
|---|---|---|
| Money unit | Integer **paise** everywhere (₹1 = 100 paise) | DB schema, pricing calculator |
| Quote validity | 5 minutes, single-use, stored in Redis | `modules/orders/quote.service.ts` |
| COD ceiling | Disabled above ₹3,000 (`COD_LIMIT_PAISE`) | quote service |
| Restaurant accept timeout | 3 minutes → auto-cancel + refund; repeated misses → 30 min busy mode | order jobs/watchdog |
| Payment expiry | 15 minutes → `PAYMENT_FAILED`; late capture auto-refunded | order jobs, payments |
| Offer window | 30 s per rider; radius widens 3→5→8 km, payout rises per attempt | dispatch service |
| Dispatch scoring | ETA 55% · acceptance 20% · idle 15% · rating 10% | `modules/dispatch/domain/scoring.ts` |
| Delivery proof | Doorstep photo (camera only) + GPS; required by default, remotely toggleable | rider app, `app_config.delivery.proofPhotoRequired` |
| Undeliverable | Only after ≥10 min at the door; photo required too | rider service |
| Call policy | Active order only (+30 min grace); 6 calls/10 min/user/order; 10 min cap | `modules/calls/call-policy.ts` |
| Coupon redemption | Race-safe conditional update inside the order transaction | promotions service |
| Settlement | Double-entry, always sums to zero (unit-tested) | `modules/finance/settlement.ts` |
| Cancellation rights | Customer: `PAYMENT_PENDING`/`PLACED`; restaurant after accept; admin until pickup; nobody after pickup | order workflow |

Full edge-case table: [edge-cases.md](edge-cases.md).

## Non-functional requirements (as implemented)

| Concern | Requirement / mechanism |
|---|---|
| Availability | Stateless API, blue-green zero-downtime deploys, `/health/ready` gates traffic; watchdogs re-kick every timer so lost jobs cannot strand orders |
| Consistency | Single `OrderWorkflow.transition()` owner with row locks; transactional outbox (at-least-once, idempotent handlers); idempotency keys on mutations (24 h replay) |
| Scale | Geo-partitioned by city/zone; Redis GEO index for riders; DB fallback if Redis down; paged/cached catalog reads |
| Cost control | Google Maps Essentials tier + per-SKU daily caps with graceful degradation; phone-first geocoding; APK size budget ≤100 MB enforced in CI |
| Privacy | Phone numbers never leave the API; masked/WebRTC calling; consent-gated analytics; DPDP account deletion (anonymise, retain ledger/orders) |
| Abuse resistance | App Check/Turnstile-gated OTP tickets, country allowlist, layered rate limits, global SMS budget breaker, GPS plausibility checks |
| Offline tolerance | Rider GPS queued on device and replayed; realtime loss degrades to 10–20 s polling on every live screen |

## Glossary pointer

Domain terms (quote, zone, dispatch lane, outbox, POD, surge, DLT…) are defined in
[glossary.md](glossary.md). Lifecycle diagrams: [order-state-machine.md](order-state-machine.md).
