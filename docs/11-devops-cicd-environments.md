# 11 — DevOps, CI/CD & environments

Canonical procedures: [deployment-vps.md](deployment-vps.md) (VPS blue-green, bootstrap, scaling,
hardening checklist, troubleshooting) and [runbook.md](runbook.md) (secrets, SMS/DLT, App Check
setup). This document is the map: environments, the 5 workflows, deploy assets, and the secrets
matrix (names only — values live in GitHub/host config, never in this repo).

## Environments

| Env | API | Admin | Mobile | Data/services |
|---|---|---|---|---|
| Local | `pnpm dev` :4000, mock/log/in-memory fallbacks allowed | `pnpm dev` :3000 | Dev builds (`pnpm android/ios` or EAS development) | Supabase CLI stack :54321/:54322, seed demo data |
| Staging/preview | Render `bocardo-api` free web service (`render.yaml`, `NODE_ENV=development`, log SMS/mock payments) | Render `bocardo-admin` (standalone `node server.js`) | EAS preview APKs | Same Supabase project (pointed via env); **never real users** (blueprint comment) |
| Production | VPS Docker blue/green behind Caddy (`api.bocardo.in`), `NODE_ENV=production` strict | VPS container behind Caddy (`admin.bocardo.in`) via `admin-deploy.yml` | EAS production AAB + automated sideload APKs published to VPS/object storage | Managed Supabase (pooler :6543), Upstash, Firebase, Razorpay, Google Maps |

State lives entirely off-box (Supabase/Upstash), so the VPS is replaceable: bootstrap a new box,
point DNS, redeploy. Host layout, runner, and Caddy mechanics: [deployment-vps.md](deployment-vps.md).

## Workflows (5, `.github/workflows/`)

All run with minimal permissions (`contents: read` except mobile-release bump job), concurrency
groups queue deploys instead of cancelling, and **none run on `pull_request`** (self-hosted runner
safety — repo must stay private; see deployment §0).

| Workflow | Trigger | Jobs / gates | Lands on |
|---|---|---|---|
| `api-deploy.yml` — *API · deploy* | Push `main` (`api/**`, `deploy/**`, itself) or manual (optional ref) | Verify on GitHub-hosted (typecheck·lint·unit tests; migration check) → optional `supabase db push` (`RUN_DB_MIGRATIONS`) → **build & blue-green release on VPS runner** (`deploy/scripts/deploy.sh`: build image → idle colour → health gates → Caddy reload → TLS verify with `X-Bocardo-Release` → drain) | `api.bocardo.in` in ~1 min incremental (3–5 min cold) |
| `admin-deploy.yml` — *Admin · deploy* | Push `main` (`admin-panel/**`, admin compose/script, Caddyfile, itself) or manual | Verify (typecheck·lint·standalone build with public env inlined) → VPS build & release (`deploy/scripts/deploy-admin.sh`) | `admin.bocardo.in` |
| `api-ops.yml` — *API · ops* | Manual only | `status` (live colour, health, history, disk) · `rollback [tag]` (~30 s, no rebuild) · `redeploy` (re-write config from secrets, re-release current image) · `logs` (refused on public repos) | VPS via self-hosted runner |
| `mobile-release.yml` — *Mobile · release APKs* | Push `main` touching any `*-app/**` (skips `[skip ci]` bump commits) or manual (`app`, `force`, `release_notes`, `skip_bump`) | Prepare: detect changed apps + bump patch/`versionCode` (`scripts/bump-mobile-version.mjs`), commit back to `main` → per-app Gradle release APK (phone ABIs, compressed libs) → **signer + ABI + ≤100 MB gates** → publish job: host APKs on VPS + register releases in `app_config` (optional R2 mirror when vars set) | Sideload APKs + in-app update prompt (force flag propagates) |
| `mobile-test-build.yml` — *Mobile · test APKs* | Push `launch/**`/`test-build/**` touching apps, or manual | Detect changed apps vs base → release-mode, debug-signed, arm64 APKs as **run artifacts only** (nothing published, no version bump, no deploy) | GitHub artifacts for testers |

Shared conventions: actions pinned to commit SHAs (Dependabot weekly keeps pins current;
`.github/dependabot.yml`); Node 22 + pnpm cache keyed on each component's lockfile;
`pnpm install --frozen-lockfile` everywhere; workflow `concurrency.cancel-in-progress: false` for
production deploys (mobile-test-build is the exception: `true`, per-ref).

## Deploy assets (`deploy/`)

| Path | Role |
|---|---|
| `deploy/scripts/bootstrap-vps.sh` | One-time host hardening (Docker live-restore, `deploy` user, ufw, fail2ban, swap, runner install) |
| `deploy/scripts/install-runner.sh` | Register GitHub self-hosted runner (`bocardo-prod` label) as systemd service |
| `deploy/scripts/write-config.sh` | Write `/opt/bocardo/shared/*.env` (600) from GitHub secrets/vars; upserts hook/dev-OTP secrets; generates `DEPLOY_SECRET` if absent |
| `deploy/scripts/deploy.sh` (253 lines) | Blue-green release: host lock, image build/reuse, idle-colour start, `/health`+`/health/ready` gates (180 s), atomic Caddy upstream switch + reload, public TLS verify, drain (SIGTERM, 30 s grace), prune to newest 5 images |
| `deploy/scripts/rollback.sh` / `status.sh` | Re-release a previous tag / report live colour, health, history, disk |
| `deploy/scripts/deploy-admin.sh` | Admin image build + container swap on the edge network |
| `deploy/scripts/publish-apk.sh` | Host a release APK (VPS path or optional R2 bucket) + register version in `app_config` for in-app updates |
| `deploy/scripts/gcp-maps-guardrails.sh` | Hard GCP quotas (~3× API caps), zero unused paid Places SKUs, billing-budget alert |
| `deploy/scripts/lib.sh` | Shared shell helpers (logging, locks, health probes) |
| `deploy/compose/api.compose.yml` | One API colour: no published ports, `/health/ready` healthcheck, memory/CPU limits (`API_MEMORY_LIMIT` 512m, `API_CPUS` 1.0, heap 384 MB defaults), log rotation, `cap_drop: ALL`, `no-new-privileges` |
| `deploy/compose/admin.compose.yml` | Admin container (`/api/health` check, same hardening pattern) |
| `deploy/compose/edge.compose.yml` | Caddy 2.10 — the **only** public ports (80/443+udp), `bocardo_edge` network, cert volumes |
| `deploy/compose/turn.compose.yml` | coturn relay (host network, HMAC REST auth, SSRF peer denials, quotas) |
| `deploy/caddy/Caddyfile` | TLS (auto Let's Encrypt), compression, security headers, imports live `upstreams/api.caddy`; `least_conn` + 5 s health checks across replicas |

Server state (`/opt/bocardo/`): `shared/api.env|admin.env|deploy.env|turn.env`, `state/active_color`,
`state/release-<colour>`, `state/releases.log`, `caddy/upstreams/api.caddy`. Full walkthrough +
day-2 ops + scaling (vertical: `API_REPLICAS×DATABASE_POOL_MAX×2` pooler math; horizontal: second
box + LB): [deployment-vps.md](deployment-vps.md).

## Secrets matrix (names only)

GitHub **environment `production` secrets**: `API_ENV_FILE` (entire prod `api.env` as one secret),
`SUPABASE_DB_URL` (only when `RUN_DB_MIGRATIONS=true`; session/direct :5432 URL), plus upserted
`SUPABASE_SEND_SMS_HOOK_SECRET`, `DEV_OTP_WEBHOOK_URL`, `FIREBASE_SERVICE_ACCOUNT_BASE64`,
`SUPABASE_SERVICE_ROLE_KEY`. **Repository variables** (public, ship in bundles): `API_DOMAIN`,
`ACME_EMAIL`, `API_REPLICAS`, `API_MEMORY_LIMIT`, `API_CPUS`, `API_HEAP_MB`, `DRAIN_SECONDS`,
`RUN_DB_MIGRATIONS`, `NEXT_PUBLIC_*`/`EXPO_PUBLIC_*` values, `ADMIN_GOOGLE_MAPS_API_KEY`,
`POSTHOG_PROJECT_KEY/HOST/PROJECT_ID`, `SENTRY_ORG`, `*_SENTRY_DSN`, optional R2 vars
(`R2_BUCKET`, `APK_PUBLIC_BASE_URL`, `R2_ENDPOINT`) with `R2_ACCESS_KEY_ID/SECRET` secrets.
Table of every API variable: `api/.env.example`; where each secret goes:
[runbook.md](runbook.md#environments--secrets).

Variable interpolation caution: avoid `$` in `API_ENV_FILE` values (Compose would interpolate);
comment lines stripped by `write-config.sh` (the 2026-12-03 audit found a DB password in one).

## Database migrations in CI

With `RUN_DB_MIGRATIONS=true`, api-deploy verifies migrations are applied **before** the new image
goes live (fails the release otherwise). Precondition: remote history aligned with
`api/supabase/migrations/` (`supabase migration list --db-url …`). DBs hand-built from
`full_schema_and_seed.sql` have no history — keep the flag off and push manually until aligned.
Expand→contract rules: [05 — Data model](05-data-model.md#migration-policy).

## Local-only tooling

`scripts/bump-mobile-version.mjs` (patch + `versionCode` bump across `package.json`, `app.config.ts`,
Gradle; used by mobile-release), `scripts/generate-app-icons.py` (icon generation). Per-app
`pnpm doctor` (`expo-doctor`) for native config sanity.
