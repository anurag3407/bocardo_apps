# Telemetry, consent and the data console

Bocardo collects three kinds of data. Each one has its own consent rule:

| What | Tool | Consent | Where it shows up |
| --- | --- | --- | --- |
| Business facts: orders, money, dispatch | Postgres (already) + PostHog server events | None needed (contract). Linked to a person only if they opted in to analytics | Console → Analytics, Product usage, Data explorer |
| Crashes and errors | Sentry | Essential (anonymous). The account id is attached only with analytics consent | Console → App health |
| Product usage: screens, taps, funnels | PostHog (apps + console) | Opt-in ("Allow" / "Accept all") | Console → Product usage |

Every integration is a **no-op without its key**, so nothing breaks before the accounts exist.

## 1. Create the accounts (one-time, ~15 min)

**PostHog** (free tier: 1M events/month). Create one project, "Bocardo", in the US or EU cloud.
- Project API key (`phc_…`): Project settings → General.
- Project ID (a number): in the project URL.
- Personal API key: avatar → Personal API keys → scope **Query: read**, limited to the Bocardo project.

**Sentry** (free tier: 5k errors/month). Create one organization and five projects:
`bocardo-api` (Node), `bocardo-admin` (Next.js), and `bocardo-customer`, `bocardo-restaurant`, `bocardo-rider` (React Native).
- Each project has a DSN: Project settings → Client keys.
- One org auth token for source-map uploads and the console's App health page: Settings → Auth tokens,
  with scopes `org:read`, `project:read`, `project:releases`, `event:read`.

## 2. Put the keys in GitHub (no SSH needed)

Repository **variables** (these values are public: they ship inside apps and web bundles):

| Variable | Value |
| --- | --- |
| `POSTHOG_PROJECT_KEY` | `phc_…` |
| `POSTHOG_HOST` | `https://us.i.posthog.com` or `https://eu.i.posthog.com` |
| `POSTHOG_PROJECT_ID` | e.g. `123456` |
| `SENTRY_ORG` | your org slug |
| `ADMIN_SENTRY_DSN` | DSN of `bocardo-admin` |
| `SENTRY_DSN_CUSTOMER` / `SENTRY_DSN_RESTAURANT` / `SENTRY_DSN_RIDER` | DSN of each app's project |

Repository **secrets**:

| Secret | Value |
| --- | --- |
| `API_SENTRY_DSN` | DSN of `bocardo-api` |
| `SENTRY_AUTH_TOKEN` | the org auth token (uploads source maps; powers App health) |
| `POSTHOG_PERSONAL_API_KEY` | the personal key with `query:read` (powers Product usage) |

The deploy workflows upsert these into `api.env` (`deploy/scripts/write-config.sh`), pass them to the
admin Docker build, and inline them into APKs. The Sentry token reaches the admin build as a BuildKit
secret, so it is never stored in an image layer. Without `SENTRY_AUTH_TOKEN`, mobile builds set
`SENTRY_DISABLE_AUTO_UPLOAD=true` and still succeed.

For local development, add the same names to `api/.env`, `admin-panel/.env.local`
(`NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_SENTRY_DSN`) and each app's `.env`
(`EXPO_PUBLIC_POSTHOG_KEY`, `EXPO_PUBLIC_POSTHOG_HOST`, `EXPO_PUBLIC_SENTRY_DSN`).

## 3. Consent model (DPDP Act 2023)

- **Mobile apps**: a bottom sheet on first launch offers **Allow** and **Essential only**, with equal weight,
  plus "Choose what to share". The choice can be changed any time in Settings → Privacy & data.
- **Console and public pages**: a cookie banner offers Accept all, Essential only and Customise. It can be
  reopened from "Cookie preferences" in the sidebar or footer.
- Every answer is written to `consent_records` (append-only: app, policy version, time, salted IP hash).
  The latest answer is copied to `profiles.analytics_consent`, so server events respect it.
- PostHog is not started until someone opts in, and it is torn down when they opt out.
- Bump `POLICY_VERSION` in `*/src/core/telemetry/consent-store.ts` and
  `admin-panel/src/core/telemetry/consent.ts`, plus `CONSENT_POLICY_VERSION` on the API, when the privacy
  notice changes. Everyone is asked again.

What is never collected: phone numbers, names, addresses, request bodies, OTPs, session replays
(off everywhere), screenshots and view hierarchies.

## 4. Event catalogue

Server (API, complete and tamper-proof; deduplicated on outbox redelivery):
`order_created`, `order_placed`, `order_accepted`, `order_ready`, `order_picked_up`, `order_delivered`
(sets `revenue`), `order_rejected`, `order_cancelled`, `order_undelivered`, `order_payment_failed`,
`dispatch_searching`, `rider_assigned`, `rider_at_restaurant`, `rider_at_drop`, `dispatch_failed`,
`order_rated`, `support_ticket_created`. Order events carry money breakdown, city/zone, coupon, item
count, first-order flag and SLA timings (`accept_seconds`, `prep_seconds`, `ride_seconds`,
`late_by_seconds`…).

All apps: `$screen` (route template, e.g. `/restaurant/[id]`), app lifecycle events (installed, updated,
opened, backgrounded), `otp_requested`, `otp_request_failed`, `signed_in`, `signed_out`, `call_started`.

Customer: `restaurant_viewed`, `search_performed`, `item_added_to_cart`, `item_quantity_increased`,
`item_removed_from_cart`, `cart_replaced`, `coupon_applied` / `coupon_removed`, `tip_selected`,
`checkout_started`, `checkout_payment_attempted`, `checkout_completed`, `checkout_failed` (reason),
`address_added`, `veg_mode_toggled`.

Restaurant: `partner_order_accepted` / `_rejected` / `_marked_ready` / `_cancelled`,
`partner_prep_extended`, `partner_order_action_failed`, `outlet_opened` / `outlet_closed`,
`menu_marked_out_of_stock` / `menu_stock_restored`, `menu_item_created` / `menu_item_updated`,
`restaurant_application_submitted` / `_resubmitted`.

Rider: `rider_went_online` / `rider_went_offline`, `rider_offer_accepted` / `_declined` /
`_accept_failed`, `rider_arrived_restaurant`, `rider_picked_up`, `rider_arrived_drop`,
`rider_delivered`, `rider_marked_undeliverable`, `rider_sos_triggered`,
`rider_application_submitted` / `_resubmitted`.

Console: pageviews, autocapture clicks, web vitals.

Add events with `track('snake_case_past_tense', { … })` from `@/core/telemetry`. Use ids and
low-cardinality values only, never personal data.

## 5. Console pages

- **Product usage** (`analytics.view`): active-now, people, sessions, daily actives per app, the customer
  purchase funnel, top screens and events, versions and OS, and consent rates. Read from PostHog through
  the API and cached for 5 minutes.
- **App health** (`errors.view`: ops, viewer, super admin): open Sentry issues across all five projects,
  with trend, people affected and crash-free sessions per app.
- **Data explorer** (`data.view`, super admin): read-only browsing of every table, including a safe
  subset of `auth.users`. It has search, typed filters, sorting, paging, a row inspector and CSV export
  of up to 10,000 rows (`data.export`; every export is written to the audit log). Columns that look
  like credentials (`*_hash`, `*token*`, `*secret*`, `*otp*`, `*password*`) are always redacted.
- Console sign-in is Google only, for invited admins (see `api/supabase/migrations/20261204000010_admin_google_signin.sql`). The TOTP step was removed on 2026-12-04.
