# 08 — Admin console (`admin-panel/`)

Next.js 16 (App Router, `output: 'standalone'` — run via `node server.js`, not `next start`),
React 19, Tailwind 4, TanStack Query, Google Maps JavaScript API. Guide:
[`admin-panel/README.md`](../admin-panel/README.md). The console has **no direct database access**: every action calls the API (`/admin/*`, generated client) and the API enforces
permissions + audit-logs mutations.

```bash
cd admin-panel
cp .env.example .env.local     # NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SUPABASE_URL/ANON_KEY, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
pnpm install
pnpm dev                       # :3000, invited Google test account
pnpm typecheck && pnpm lint && pnpm build
pnpm gen:api                   # regenerate client (tags: admin, users, health, consent)
```

## Routing & features

Route files in `src/app/(console)/` are thin; each exports a view from `src/features/<x>/`.

| Route | Feature view | What ops does there |
|---|---|---|
| `/` | `overview/overview-view` | Delivered sales, role-specific tasks, live queues, city-filtered performance |
| `/live` | `live/live-view` | Live ops map + realtime alert feed (no-rider, silent rider, SOS) |
| `/orders`, `/orders/[id]` | `orders/orders-view`, `order-detail-view` | Order lookup, event timeline, cancel/reassign/refund, delivery-photo dispute review |
| `/approvals` | `approvals/approvals-view` | FIFO restaurant/rider applications (24 h SLA), document review modals |
| `/restaurants`, `/riders` | `restaurants/*`, `riders/*` (+ review modals) | Partner/rider lists, KYC documents, status/terms, COD cash deposits |
| `/users` | `users/users-view` | Customer lookup, block/unblock |
| `/zones` | `zones/zones-view` | Draw zone polygons (Google Maps), fees, surge, rain mode; city pause/delete (latest main change) |
| `/coupons` | `coupons/coupons-view` | Coupon create/edit |
| `/payouts` | `payouts/payouts-view` | Run payout cycle, mark paid |
| `/tickets` | `tickets/tickets-view` | Support queue; resolve with partial refund |
| `/analytics/costs` | `analytics/costs-view` | Delivered sales, actual refunds and reconciled partner shares; totals or per delivery. See [report definitions](../admin-panel/README.md#reading-the-numbers). |
| `/analytics/*` | `analytics/*` (growth/customers/operations/partners) | Trends, top restaurants/dishes, operations metrics |
| `/product` | `product/product-view` | PostHog product usage (funnel, screens, versions, consent rates) |
| `/health` | `health/health-view` | Sentry app-health rollup across the 5 projects |
| `/data` | `data/data-view` (+ `csv.ts`) | Super-admin read-only table browser, typed filters, CSV export ≤10,000 rows (audited, credential columns redacted) |
| `/audit` | `audit/audit-view` | Audit log |
| `/admins` | `admins/admins-view` | Invite admins, change roles (super_admin) |
| `/settings` | `settings/settings-view` | Remote `app_config` (dispatch, OTP, delivery proof, `min_app_version`…), console access grants |
| `/login`, `/auth/callback` | `features/auth/login-form` | Google sign-in for invited admins |
| `/privacy`, `/terms`, `/delete-account` (+ `.html` aliases) | public pages | Legal/store-listing pages hosted on the web origin (`EXPO_PUBLIC_WEB_URL` in apps points here) |

Shared building blocks: `src/components/ui/` (charts, modal, toast, role-gate), `shell/` (sidebar,
providers), `consent/` (cookie banner), `features/common/` (city picker, Google Maps loader +
map-view, realtime hook, action hook), `core/auth/` (claims, `use-admin`, `use-access`),
`core/api/` (generated client + error mapping), `core/telemetry/` (consent + PostHog/Sentry),
`src/proxy.ts` (Next 16 middleware), `instrumentation*.ts` (Sentry server/client).

## Access control (two layers)

1. **Edge gate — `src/proxy.ts`:** refreshes the Supabase session cookie and redirects non-admins
   to `/login` before rendering. Public paths: `/login`, `/auth/callback`, `/api/health`, legal
   pages. Optimistic only.
2. **API enforcement (authoritative):** `@Can('<permission>')` on every `/admin/*` endpoint;
   the console hides/disables via `GET /admin/access` + `RoleGate`, but the API re-checks every request.
   Query data is isolated per account and current permission set. Six roles — `super_admin` (all), `ops`, `onboarding`, `support`,
   `finance`, `viewer` — across 31 permissions. Matrix source:
   [`api/src/common/auth/permissions.ts`](../api/src/common/auth/permissions.ts); per-page role
   table: [`admin-panel/README.md`](../admin-panel/README.md). Highlights: refunds =
   support/finance; zone manage/cities = ops (cities super_admin only); data view/export, config,
   admin accounts = super_admin only; every mutation lands in `audit_logs`.

Sign-in: Google provider with a `before_user_created` hook refusing non-invited emails
(migration 0010); invites create confirmed users so Google links to them. TOTP step was removed
2026-12-04. Test with an invited account on an isolated Supabase project.

## Realtime & data

Subscribes to private channels (`admin:ops:<city>`, `admin:approvals`, order topics) via
`features/common/use-realtime.ts`, with polling fallbacks in views. All data flows through TanStack
Query hooks from the generated client — views never call Supabase for business data.

## Deploy

`Dockerfile`-less Next standalone built by `admin-deploy.yml` on the VPS (blue-green behind Caddy at
`admin.bocardo.in`; see [deployment-vps.md](deployment-vps.md) and `deploy/scripts/deploy-admin.sh`).
`render.yaml` also defines a staging `bocardo-admin` service. Health: `GET /api/health` →
`{ok: true, service: 'bocardo-admin'}` (used by both compose healthchecks and Render).
