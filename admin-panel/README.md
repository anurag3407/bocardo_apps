# Bocardo business desk

Next.js App Router, Tailwind, TanStack Query and Google Maps. This is the web console, not a fourth mobile binary.

## Local setup

Use Node 22.18+ and the project’s pnpm version. Configure a local API and Supabase project with an invited Google test account. Do not use production operators or real order data in demos.

```sh
cd admin-panel
cp .env.example .env.local  # only if .env.local does not already exist
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3000` and sign in with the invited account. Keep private keys on the API. Regenerate the console client with `pnpm gen:api` after updating `api/openapi.json`. Do not edit generated models by hand.

## What to open

| Task | Where | Access |
|---|---|---|
| See orders, sales today and tasks | Overview | All verified admin roles; tasks depend on permissions |
| Find an order | Orders | Operations, support, finance, viewer |
| Assign a rider | Overview → orders needing a rider | Operations |
| Check sales, returns and recorded costs | Reports → Costs & refunds | Operations, finance, viewer |
| Review service times, partners or customers | Reports | Operations, finance, viewer |
| Check bank transfers | Payouts | Finance |
| Manage roles | Admins & roles | Super admin only |

Super admins have every permission. The authoritative list is `api/src/common/auth/permissions.ts`. The console first verifies the session and `GET /admin/access`, then isolates cached data by identity and actual permissions. The API authorizes each request. A role change or sign-out replaces the old query cache.

## Reading the numbers

- **Today** starts at midnight in India. Confirmed totals exclude pending and failed payments. The live queue includes checkouts still paying and unfinished orders from earlier dates. Lost orders include rejected, cancelled and undelivered ones. Support, payout and sign-in counts cover all cities.
- **Reports** use 7, 14, 30 or 90 Indian calendar days, including today so far. Comparisons stop at the same time of day in the prior period. Orders are grouped by creation date, not by delivery or bank payment date. The overview checks every 15 seconds. The sales report checks every two minutes; the API can reuse a report for up to a minute. Check the printed cutoff.
- **Before discounts** = food + packaging + delivery fee + platform fee + taxes + tips on delivered orders. **Delivered sales** use the order total after discounts. **Sales after refunds** subtract only processed refunds against those deliveries. Refunds follow their original order even when completed later, so a past period can change. Other-order, pending and failed refunds are separate.
- **Recorded shares** are restaurant earnings, rider pay and tips, taxes, and the signed Bocardo remainder before refunds. COD money held or deposited by a rider is not earnings. The split is withheld until every delivery balances. A dash means unavailable; a verified zero is shown as zero. Unit figures divide by delivered orders, rounded to paise. Refund status always shows period totals.
- **Not profit:** payment processing fees, refund allocation and overhead are not tracked here. Partner earnings are not bank transfers. The report neither issues refunds nor changes payouts.
- **Order lookup:** choose the right city and tab, enter a full code or at least four phone digits, then search. Use Older/Newer for 30-row pages; active queues update only on page one.

## Release checks

Roll out the matching admin API before the web panel. The read-only queries use the existing tables. The index-only migration `api/supabase/migrations/20261217000011_admin_reporting_indexes.sql` is unapplied until the database release. For a busy production database, have the database operator prebuild the indexes concurrently outside a transaction and verify they are valid before normal migration. Never run a database reset for this change.

```sh
# From admin-panel/
node --test test/cost-summary.test.mjs
pnpm typecheck && pnpm lint && pnpm build

# From api/ with initdb and pg_ctl on PATH
node -r ts-node/register/transpile-only test/admin-reporting.local.cjs
```

The database smoke test creates a disposable Unix-socket-only PostgreSQL cluster, synthetic records and test tables. It checks the Nest read services, order paging, refunds, coverage, signed settlements, city boundaries and index replay, not a real Supabase login, live provider, or production performance. Verify those separately in staging.

[Operator guide](../docs/08-admin-console.md) · [API contract](../docs/04-api-contract.md) · [Security](../docs/09-security-compliance.md) · [Operations](../docs/13-observability-operations.md)
