# Glossary

Domain and platform terms used across code and docs. Code identifiers are given where they exist.

| Term | Meaning |
|---|---|
| **Paise** | Money unit: ₹1 = 100 paise. All prices/fees are integer `*_paise` fields |
| **Quote** | Server-priced, 5-minute single-use cart pricing (`POST /orders/quote`, Redis). Orders are created only from a quote |
| **Zone** | PostGIS polygon service area; unit of pricing, surge, rain mode, serviceability (`zones` table) |
| **City** | Parent of zones; rider GEO sets and pricing partition by city/zone |
| **Order lane / dispatch lane** | Two lifecycles on the `orders` row: `order_status` (payment→delivered) and `dispatch_status` (UNASSIGNED→DONE/FAILED). See [order-state-machine](order-state-machine.md) |
| **OrderWorkflow** | Sole mutator of order lifecycle (`modules/orders/order-workflow.service.ts`): lock → legality → update+version → event → outbox |
| **Offer** | 30-second assignment proposal to one rider (`rider_offers`); sequential with widening radius/rising payout |
| **Outbox** | Transactional event table + poller (`platform/outbox`): at-least-once side effects, idempotent handlers, dead-letter after 12 attempts |
| **Watchdog** | Periodic sweep re-kicking stuck timers (unaccepted, unpaid, no-live-offer searches, silent riders) under Redis locks |
| **Prep time** | Restaurant-estimated minutes to ready; dispatch starts at `prep − 10 min` |
| **Busy mode** | Restaurant temporarily not accepting: manual, or auto 30 min after repeated accept-timeout misses |
| **COD cash** | Cash collected by rider on delivery; tracked per rider, deposit recorded by finance, caps dispatch eligibility |
| **Settlement / ledger** | Double-entry bookkeeping posted on `DELIVERED` (`ledger_entries`); always sums to zero |
| **Payout run** | Periodic aggregation of rider/partner earnings → external transfer → marked paid in console |
| **POD (proof of delivery)** | Camera-only doorstep photo + GPS, verified by API; required by default (`app_config.delivery.proofPhotoRequired`) |
| **OTP (delivery)** | 4/6-digit code customer shares at the door; derived via `APP_SECRET`; verified server-side on `deliver` |
| **Ticket (OTP)** | Single-use 3-min human-verification token gating SMS sends (`POST /auth/otp-ticket`) — distinct from delivery OTP |
| **App Check** | Firebase device attestation (Play Integrity / App Attest) proving a real app instance |
| **DLT** | TRAI Distributed Ledger — India mandates registered sender/template IDs for SMS (Principal Entity, header, template) |
| **Masked calling** | Calls via platform number (legacy PSTN) or WebRTC so personal numbers are never exchanged |
| **VoIP / WebRTC** | In-app voice calling: SDP via API, media peer-to-peer (DTLS-SRTP) or via TURN relay; `USE_IN_APP_CALLING` error for legacy path |
| **TURN / coturn** | Relay server for NAT-blocked calls (`deploy/compose/turn.compose.yml`); credentials minted by API (HMAC, TTL) |
| **ICE servers** | STUN/TURN endpoints handed to clients (`modules/calls/ice-servers.ts`) |
| **Realtime topic/channel** | Private Supabase broadcast channel (`order:<id>`, `restaurant:<id>`, `rider:<id>`, `user:<id>`, `admin:ops:<city>`), RLS-authorized |
| **Surge / rain mode** | Per-zone pricing levers: multiplier (×1.0–3.0) and rain surcharge flag, console-controlled |
| **Free delivery threshold** | `free_delivery_above_paise` per zone: delivery fee waived above it |
| **Home feed** | Customer landing content: curated/popular sections (`catalog/home-feed.service`, recommendation scoring) |
| **Geohash-cell cache** | Nearby-restaurant results cached per geo cell, invalidated on edits |
| **Blue/green** | Zero-downtime release: idle colour starts, gates on health, Caddy swaps upstream, old colour drained |
| **Colour** | Release slot name (`blue`/`green`) in the VPS deploy; containers `bocardo-<colour>-api-N` |
| **EAS profile** | Expo Application Services build config: `development` (dev client APK), `preview` (tester APK), `production` (AAB) |
| **Dev build / dev client** | Custom Expo build containing native modules — required instead of Expo Go |
| **OTA update** | `eas update` JS bundle push within the same `runtimeVersion` (appVersion policy) |
| **RBAC / permission** | Admin roles (`super_admin`, `ops`, `onboarding`, `support`, `finance`, `viewer`) bundle 31 permissions (`common/auth/permissions.ts`); `@Can('…')` enforces |
| **Access-token hook** | Postgres function stamping `app_roles`/`admin_role` into Supabase JWTs at issuance |
| **Consent (analytics)** | DPDP opt-in for PostHog/product analytics; proven by append-only `consent_records` |
| **Sentry / PostHog** | Error tracking (5 projects) / product+business analytics; both no-op without keys, consent-gated where personal |
| **DPDP** | India's Digital Personal Data Protection Act 2023 — consent, minimisation, deletion rights |
| **Expand→contract** | Migration/deploy pattern keeping old+new code compatible across blue/green overlap |
| **Colour gate / readiness** | `/health/ready` (DB ok) gates traffic rotation; `/health` is liveness only |
| **Session token (Places)** | Google Places session grouping autocomplete+details into one billed session |
