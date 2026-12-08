# 05 — Data model

Supabase Postgres is the system of record. Schema lives in `api/supabase/migrations/` (10 files),
seeded by `api/supabase/seed.sql`. The API connects as owner via Kysely (`api/src/infra/database/`,
types in `db.types.ts`); clients have **no direct table access** since migration
`20261201000007` revoked anon/authenticated grants — RLS/Realtime policies remain as defense in
depth for Auth/Realtime/Storage surfaces. Money is integer paise; locations are lat/lng columns
plus generated PostGIS `geography` columns.

## Tables (34) by domain

### Identity & consent

| Table | Purpose / key columns |
|---|---|
| `profiles` | One row per `auth.users` id. `roles text[]` (customer/restaurant/rider/admin subset), `admin_role`, `is_blocked`, `deleted_at`, analytics-consent denormalisation (`analytics_consent`, `consent_policy_version`) |
| `device_tokens` | FCM tokens per user+app+platform (`token` unique) |
| `consent_records` | Append-only consent proof: app, analytics bool, policy version, source, salted IP hash (migration 0009) |

### Geography & addresses

| Table | Purpose |
|---|---|
| `cities` | `name` unique, `timezone` (default `Asia/Kolkata`), `is_active` |
| `zones` | Serviceability + pricing unit: `boundary geography(Polygon)`, base/per-km fees, platform fee, free-delivery threshold, `surge_multiplier` (1.0–3.0), `rain_mode`; unique `(city_id, name)` |
| `addresses` | User addresses with generated point geography, soft-delete via `deleted_at` |

### Restaurants & catalogue

| Table | Purpose |
|---|---|
| `restaurants` | Status (`pending/active/suspended/rejected`), hours/busy state, commission terms, onboarding/compliance columns (owner, FSSAI/PAN/GST docs, bank details — migration 0005) |
| `restaurant_members` | User↔restaurant membership with role (owner/manager/staff enforced in `restaurant-access.service`) |
| `restaurant_hours` | Per-weekday open/close windows |
| `menu_categories` · `menu_items` · `item_variants` · `addon_groups` · `addons` | Menu tree: categories → items (price_paise, veg, bestseller) → variants; add-on groups with min/max select rules |

### Riders

| Table | Purpose |
|---|---|
| `riders` | Vehicle, KYC status, city, COD cash held, onboarding/compliance columns (Aadhaar/PAN/licence/RC/insurance/banking — migration 0006) |
| `rider_offers` | Dispatch offers: offer status, expiry, payout; unique partial index = one accepted offer per order |
| `rider_location_pings` | GPS breadcrumbs (written ~every 30 s; pruned after 90 days) |

### Orders, payments & money

| Table | Purpose |
|---|---|
| `orders` | Lifecycle + dispatch lanes on one row (see [order-state-machine](order-state-machine.md)), money breakdown in paise, coupon link, delivery-proof path/GPS (migration 0004), `version` for optimistic transitions |
| `order_items` | Line snapshots (variant/add-ons, unit prices at order time) |
| `order_events` | Append-only event log (actor, metadata) shown in the console timeline |
| `coupon_redemptions` | Per-order coupon usage (race-safe redemption writes here) |
| `coupons` | `discount_type/value`, caps, min order, first-order-only, per-user limit, validity |
| `payments` | Razorpay payment rows (method/status enums) |
| `refunds` | Refund rows created before money moves; outbox executes with retries |
| `webhook_events` | Provider webhook dedupe log (pruned after 30 days) |
| `ledger_entries` | Double-entry settlement lines (always sum to zero per order) |
| `payouts` | Payout runs per rider/period; marked paid after external transfer |

### Support, platform, telemetry

| Table | Purpose |
|---|---|
| `ratings` | One rating per order (unique), only after `DELIVERED` |
| `support_tickets` | Customer/partner/rider tickets; support resolution may issue partial refunds |
| `call_logs` | Every call: caller/callee roles, provider, status, duration (migration 0004 + VoIP columns in 0008) |
| `otp_send_log` | OTP outcomes (sent/blocked/failed) powering ops monitoring |
| `outbox` | Transactional outbox rows (processed rows pruned after 7 days) |
| `audit_logs` | Every admin mutation (actor, action, target, metadata) |
| `app_config` | Remote config key/value: `min_app_version`, dispatch tuning, OTP limits, delivery proof flag, maps budgets… |

## Enums (core schema, migration 0001 unless noted)

`order_status` (10 values: `PAYMENT_PENDING … UNDELIVERED`), `dispatch_status` (8:
`UNASSIGNED … FAILED`), `payment_method` (cod/online), `payment_status` (5), `offer_status` (5),
`restaurant_status` (4), `kyc_status` (4), `vehicle_type` (bicycle/scooter/motorcycle/ev),
`client_app` (customer/restaurant/rider/admin), `ticket_status` (4), `refund_status` (3),
`actor_type` (customer/restaurant/rider/system/admin), `admin_role`
(super_admin/ops/support/finance + onboarding/viewer added in migration 0008).

## Relationships (textual ER)

```
cities 1─N zones 1─N addresses(serviceable-by-point) ; cities 1─N restaurants, riders
profiles 1─N addresses · device_tokens · consent_records
restaurants 1─N restaurant_members(N─1 profiles) · restaurant_hours · menu_categories 1─N menu_items
menu_items 1─N item_variants · addon_groups 1─N addons
customers/restaurants/riders 1─N orders 1─N order_items · order_events · payments · refunds · call_logs
orders N─0..1 coupons (via coupon_redemptions) · orders 1─N rider_offers · ledger_entries · ratings(0..1)
riders 1─N rider_offers · rider_location_pings · payouts
support_tickets N─1 profiles (raiser) · audit_logs N─1 profiles (admin actor)
```

Geo queries use PostGIS: zone coverage `st_covers`, restaurant radius checks, GiST indexes on
boundaries/points; search uses `pg_trgm`. Extensions: `postgis`, `pg_trgm`, `pg_cron`
(housekeeping: prune outbox 7 d / pings 90 d / webhook ids 30 d nightly; clear expired busy mode
every minute — migration 0003).

## Migrations (10 files, `api/supabase/migrations/`)

| File | Change |
|---|---|
| `20261021000001_core_schema.sql` | All core tables/enums/indexes (564 lines) |
| `20261021000002_auth_rls_realtime.sql` | Profile bootstrap trigger, access-token hook (roles into JWT), RLS + Realtime channel authorization (`can_view_order`, restaurant-member checks) |
| `20261021000003_housekeeping.sql` | pg_cron pruning + busy-mode clearing |
| `20261022000004_pod_calls_otp.sql` | Delivery-proof columns, `call_logs`, `otp_send_log` |
| `20261109000005_restaurant_onboarding_compliance.sql` | Restaurant KYC/banking columns |
| `20261109000006_rider_onboarding_compliance.sql` | Rider KYC/banking columns |
| `20261201000007_security_and_money_hardening.sql` | Revoke client table grants; harden money paths |
| `20261203000008_launch_rbac_voip_reco.sql` | Admin roles onboarding/viewer, VoIP realtime topic `user:<uid>`, reco indexes, approval timestamps |
| `20261204000009_consent_and_telemetry.sql` | Consent columns + `consent_records` |
| `20261204000010_admin_google_signin.sql` | `before_user_created_hook` (Google sign-in = invited admins only) |

Also in `api/supabase/`: `config.toml` (local stack, test OTPs, enabled hooks), `seed.sql` (176
lines; demo data), and `full_schema_and_seed.sql` (1015-line snapshot — **not** a migration path;
databases built from it have no migration history, see deployment warning).

### Migration policy

- **Expand → contract** (blue-green overlap + rollback safety): add nullable/defaulted first,
  backfill, enforce later; renames = add new + dual-write → read new → drop old; indexes
  `CONCURRENTLY` in their own migration. Order of operations vs deploy:
  [deployment-vps.md](deployment-vps.md#database-migrations-expand--contract).
- Local: `npx supabase db reset` reapplies everything + seed. Prod: `supabase db push` (manual, or
  CI `RUN_DB_MIGRATIONS=true` in api-deploy after history is aligned — verify with
  `supabase migration list --db-url …` first).
- Type safety: `pnpm db:types` (`kysely-codegen`) introspects the DB into `db.generated.ts` for
  diffing against hand-maintained `db.types.ts`.

## Access control at the data layer

- API role bypasses RLS and is the only writer; clients reach data via API, Auth, private Realtime
  broadcast channels (`order:<id>`, `restaurant:<id>`, `rider:<id>`, `user:<id>`, `admin:ops:<city>`,
  `admin:approvals`) authorized by RLS on `realtime.messages`, and Storage (private buckets:
  delivery proofs under `<rider_id>/<order_id>/…`, KYC documents).
- Every app also polls (10–20 s) as Realtime fallback; publishers time out at 4 s so Realtime can
  never wedge the outbox.

## Retention & privacy

Processed outbox >7 d, location pings >90 d, webhook ids >30 d pruned by pg_cron. Account deletion
(DPDP): personal data anonymised, `deleted_at` set; orders/ledger retained; refused mid-order
([09 — Security](09-security-compliance.md#privacy--compliance-dpdp)).
