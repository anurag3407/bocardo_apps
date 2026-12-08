# 13 — Observability & operations

Setup detail: [telemetry.md](telemetry.md). Day-2 procedures: [runbook.md](runbook.md),
[deployment-vps.md §6/§9](deployment-vps.md#6-day-2-operations-from-the-browser). This is the map of
signals, where they surface, and who acts on them.

## Health signals

| Signal | Endpoint / source | Meaning |
|---|---|---|
| API liveness | `GET /health` → `{status: ok}` | Process up (Docker HEALTHCHECK, Caddy upstream checks every 5 s) |
| API readiness | `GET /health/ready` → DB `ok|down` (503 on down), cache `ok|degraded` | Load balancer routes only when DB is reachable; cache loss degrades, never blocks. Public by design — OTP plumbing deliberately not reported here |
| Admin health | `GET /api/health` → `{ok: true, service: 'bocardo-admin'}` | Console container up (compose + Render checks) |
| Release identity | `X-Bocardo-Release: <colour>-<sha>` header + `/opt/bocardo/state/releases.log` | Which build serves traffic, who released when |

External uptime check on `/health/ready` is recommended (UptimeRobot/Better Stack free tiers).

## Errors & performance — Sentry (5 projects)

`bocardo-api` (Node), `bocardo-admin` (Next.js), `bocardo-customer`, `bocardo-restaurant`,
`bocardo-rider` (React Native). API: `src/instrument.ts` + Fastify error handler; trace sampling
default 0.1 (`SENTRY_TRACES_SAMPLE_RATE`). Mobile/admin instrumentations mirror this. No-op without
DSN. Console → **App health** (`errors.view`: ops/viewer/super_admin) lists open issues across all
projects with trend, affected users, crash-free sessions — read via org token (`event:read` etc.).
Source-map uploads in CI are optional (`SENTRY_DISABLE_AUTO_UPLOAD` fallback keeps builds green).

## Product/business analytics — PostHog

- **Server events (API, tamper-proof, outbox-deduped):** `order_created/placed/accepted/ready/
  picked_up/delivered` (with `revenue`), `order_rejected/cancelled/undelivered/payment_failed`,
  `dispatch_searching`, `rider_assigned/at_restaurant/at_drop`, `dispatch_failed`, `order_rated`,
  `support_ticket_created` — carrying money breakdown, city/zone, coupon, SLA timings
  (`accept_seconds`, `prep_seconds`, `ride_seconds`, `late_by_seconds`).
- **Client events:** `$screen` + lifecycle in all apps; customer funnel (`item_added_to_cart` →
  `checkout_started/completed/failed`…), restaurant partner actions, rider trip actions, console
  pageviews/vitals. Full catalogue: [telemetry.md](telemetry.md#4-event-catalogue). Add events via
  `track('snake_case_past_tense', …)` from `@/core/telemetry` — ids/low-cardinality only, **never PII**.
- **Gating:** business facts need no consent (contract); linking a person to server events and all
  client product events require analytics opt-in ([09](09-security-compliance.md#privacy--compliance-dpdp-act-2023)).
  Console → **Product usage** (`analytics.view`) reads PostHog through the API (5-min cache).

## Operational data in Postgres/console

| Surface | Signal | Console page / query |
|---|---|---|
| Live network | Rider positions, order states, alerts (no-rider, silent rider, SOS) | Live ops (`live.view`), realtime `admin:ops:<city>` |
| Approvals SLA | Pending restaurant/rider applications (FIFO, 24 h) | Approvals inbox |
| Money | Ledger entries, payouts, COD cash per rider | Payouts, order detail, riders |
| Abuse/cost | `otp_send_log` outcomes, Maps per-SKU daily counters (Redis, IST day) | Overview tiles |
| Audit | Every admin mutation | Audit log (`audit.view`, finance) |
| Outbox health | Unprocessed/dead-letter rows (12 attempts) | `status` via *API · ops*; DB inspection (`outbox` table) |
| Data explorer | Super-admin read-only browsing + audited CSV export | Data (`data.view`/`data.export`) |

Logs: container JSON logs (`docker logs bocardo-<colour>-api-1`, rotated 5×10 MB; Caddy access logs
similar) — ship to a log service for retention/search. Deploy failures print container logs in the
workflow (commonly env-validation errors naming the missing variable).

## Alert → action quick map

| Alert / symptom | First action | Detail |
|---|---|---|
| `/health/ready` 503 | Check DB reachability (Supabase paused? wrong `DATABASE_URL`?) | deployment troubleshooting |
| "No rider" orders piling | Live ops → orders *No rider* tab: reassign or cancel; check rider pool/GPS freshness | runbook common ops |
| Silent rider mid-trip | Alert feed → contact rider; auto-reassign after 6 min pre-pickup is automatic | edge-cases |
| SOS | Alert feed → emergency protocol; audit log has the event | riders service |
| OTP blocked spike / budget alert | Suspected SMS pumping: review `otp_send_log`, lower `otp.hourlyBudget`, confirm App Check enforcement | runbook |
| Deploy `crashed during startup` | Read printed logs (env validation names the var), fix `API_ENV_FILE`, re-run; nothing went live | deployment §10 |
| Outbox dead-letters growing | Inspect rows/handlers; handlers are idempotent — fix cause, rows retry with backoff | platform/outbox |

## Incident basics

1. **Tabs first:** Actions → *API · ops → status*; console Live ops + Overview; Sentry App health.
2. **Contain:** rollback (`rollback` ~30 s) beats debugging live; config fixes via console
   `app_config` (≤60 s pickup) beat redeploys for tuning knobs (surge, dispatch, proof-photo flag).
3. **Comms:** note release colour/SHA from `X-Bocardo-Release` in every report — it identifies the build.
4. **After:** postmortem = timeline, root cause in code/config, prevention (test/guardrail), doc fix
   appended to [runbook.md](runbook.md) or [deployment-vps.md](deployment-vps.md) same week.
