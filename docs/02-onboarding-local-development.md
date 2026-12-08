# 02 — Onboarding & local development

Everything a new engineer needs to run Bocardo locally and verify the setup. Component READMEs are
the short versions; this is the complete path. Production secrets and deploys are in
[runbook.md](runbook.md) and [11 — DevOps](11-devops-cicd-environments.md) — never use real
credentials locally.

## Prerequisites

| Tool | Version / notes |
|---|---|
| Node.js | 22+ (CI pins 22; `api`/`admin-panel` declare `pnpm@10.33.0`) |
| pnpm | 10 (`corepack enable` or install pnpm 10) |
| Docker | For the local Supabase stack only (Postgres/Auth/Realtime/Storage) |
| Supabase CLI | `npx supabase …` from `api/` (no global install needed) |
| Xcode and/or Android Studio | Mobile apps use native modules (Firebase, Maps, Razorpay, WebRTC) — they run as **development builds**, never Expo Go or a browser |
| Optional | `gh` (GitHub CLI) for repo ops; `eas-cli` via `npx eas …` for cloud builds |

There is **no root workspace**: each of the five apps has its own `package.json`, lockfile, and
`.env`. Install per component. Nothing is shared by package — clients are generated from
`api/openapi.json` (see [04 — API contract](04-api-contract.md#code-generation-orval)).

## Access you will need (ask your lead)

| Access | Needed for | Notes |
|---|---|---|
| GitHub repo | All work | Private repo expected (self-hosted deploy runner); see deployment hardening in [deployment-vps.md](deployment-vps.md) |
| Supabase project (local keys are enough to start) | DB/Auth/Realtime | Local stack mints its own keys; prod project access is gated — request read-only first |
| Firebase project files | Mobile dev builds | `google-services.json` per app already lives in each `*-app/firebase/` folder (git-ignored); ask for iOS `GoogleService-Info.plist` if working on iOS |
| EAS / Expo account | Cloud dev builds & releases | Only when building without a local native toolchain; release signing secrets live in EAS/GitHub, never in repo |
| Sentry / PostHog | Telemetry work | Optional locally — every integration is a no-op without keys ([telemetry.md](telemetry.md)) |
| Razorpay/Mapbox/Google keys | Payment/maps work | API works fully offline with mock/log fallbacks; production **refuses** fallbacks ([09](09-security-compliance.md)) |

Never commit `.env` files, service-account JSON, or keystores — `.gitignore` excludes them; CI
fails release builds without the real signing key (see [12](12-release-management.md)).

## Run everything locally (canonical order)

```bash
# 1. Database + Auth + Realtime (local Supabase)
cd api
npx supabase start          # Postgres :54322, Auth/Realtime :54321, Studio :54323
npx supabase db reset       # applies supabase/migrations/* + seed.sql (demo city, restaurants, users)

# 2. API
cp .env.example .env        # fill SUPABASE_SERVICE_ROLE_KEY from `npx supabase status`
pnpm install
pnpm dev                    # http://localhost:4000 · Swagger UI at /docs · GET /health/ready

# 3. Admin console
cd ../admin-panel
cp .env.example .env.local  # NEXT_PUBLIC_API_URL=http://localhost:4000 etc.
pnpm install && pnpm dev    # http://localhost:3000

# 4. Mobile apps (repeat per app; builds the dev client the first time)
cd ../customer-app          # or restaurant-app / rider-app
cp .env.example .env        # EXPO_PUBLIC_API_URL: use your LAN IP on a physical device!
pnpm install
pnpm ios                    # or: pnpm android   — afterwards just `pnpm start`
```

Physical-device gotchas:

- `EXPO_PUBLIC_API_URL=http://localhost:4000` only works in a simulator. On a phone use
  `http://<your-lan-ip>:4000` (same Wi-Fi), or `pnpm start --tunnel`.
- `localhost:8081` in Chrome shows only Metro's JSON manifest — that is expected, not a bug.
- No Android Studio? Build a cloud dev client: `eas build -p android --profile development`,
  install the APK, then `pnpm start --lan` and open the project from the dev client.

## Environment variables (where each lives)

| Component | File | Prefix / key examples |
|---|---|---|
| API | `api/.env` (from `api/.env.example`, ~70 vars) | `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_SECRET`, `DEPLOY_SECRET`, Upstash, QStash, Firebase, Google Maps, Razorpay, SMS/OTP, TURN, Sentry/PostHog, `ALLOW_DEV_FALLBACKS` |
| Mobile apps | `<app>/.env` (from `.env.example`) | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`, `EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN`, plus `GOOGLE_SERVICES_JSON` path |
| Admin | `admin-panel/.env.local` | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` |
| Release builds | **EAS env vars / GitHub vars**, not `.env` | `.env` is git-ignored and never uploaded; `app.config.ts` fails the build if release `EXPO_PUBLIC_*` values are missing or non-https (`eas env:list preview` to inspect) |

Full API variable catalogue with comments: `api/.env.example`. Modes: with Upstash/QStash/Firebase/
Maps/Razorpay unset, the API falls back to in-memory/log/mock adapters and the whole order flow
still works; with `NODE_ENV=production` (and no `ALLOW_DEV_FALLBACKS`) it **refuses to boot** on
fallbacks. See [06 — Backend](06-backend-development.md#configuration) and [09](09-security-compliance.md).

## Demo accounts (seeded, local only)

From `api/supabase/seed.sql` + `api/supabase/config.toml` test OTPs (all OTP `123456`):

| App | Login |
|---|---|
| Customer | +91 99999 00001 |
| Restaurant (Biryani Bros) | +91 99999 00002 |
| Rider (approved) | +91 99999 00003 |
| Admin console | `admin@bocardo.app` / `Admin@12345` (local Supabase email user) |

Coupons: `WELCOME50` (first order), `FLAT75`. Seed data also creates a demo city/zone(s),
restaurants with menus/variants/add-ons, addresses, and `app_config` rows. Re-seed any time with
`npx supabase db reset` from `api/`.

## First-day verification checklist

Run these before opening a PR (details in [10 — Testing & QA](10-testing-qa.md)):

```bash
cd api && pnpm typecheck && pnpm lint && pnpm test        # unit: state machine, pricing, dispatch, settlement…
cd api && E2E=1 SUPABASE_ANON_KEY=… pnpm test:e2e          # full COD lifecycle vs local stack (needs running Supabase)
cd customer-app && pnpm typecheck && pnpm lint            # repeat for restaurant-app, rider-app
cd admin-panel && pnpm typecheck && pnpm lint && pnpm build
curl -s localhost:4000/health/ready                       # {database: ok, cache: ok|degraded}
```

Manual smoke (customer app, dev build): sign in with the demo OTP → home feed loads → open a
restaurant → add item → checkout quote → place COD order → watch it ring in the restaurant app →
accept → rider trip → OTP delivery → order shows `DELIVERED`. The e2e test automates the backend
half of this journey.

## Common first-run problems

| Symptom | Fix |
|---|---|
| App connects nowhere on a real phone | `EXPO_PUBLIC_API_URL` still `localhost` → use LAN IP or `--tunnel`; restart Metro after env changes |
| Expo Go / browser "doesn't work" | By design — native modules require a dev build (`pnpm android`/`pnpm ios` or EAS development profile) |
| `SUPABASE_SERVICE_ROLE_KEY` errors | Copy it from `npx supabase status` into `api/.env` (service-role key never goes in apps) |
| Login OTP never arrives locally | Expected: demo phones use `[auth.sms.test_otp]` `123456` in `api/supabase/config.toml` — no SMS is sent |
| Swagger `/docs` missing | Off by default in production (`API_DOCS_PUBLIC`); locally it serves at `:4000/docs` |
| Admin redirects to login forever | Local admin user must exist (seed/`supabase status` flow gives the demo admin); `proxy.ts` gates non-admins optimistically, API enforces for real |
| Port conflicts | API `:4000`, admin `:3000`, Supabase `:54321/:54322/:54323`; stop other local stacks or remap |

More: [15 — Troubleshooting & FAQ](15-troubleshooting-faq.md).

## Where to go next

- Backend work → [06 — Backend development](06-backend-development.md)
- Mobile work → [07 — Mobile apps](07-mobile-apps.md)
- Console work → [08 — Admin console](08-admin-console.md)
- "Why is it built this way?" → [ADR index](adr/README.md)
