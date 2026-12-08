# 12 — Release management

## Versioning

| Surface | Scheme | Source of truth |
|---|---|---|
| Mobile apps | Semver patch `0.0.x` (all three at `0.0.12` at time of writing) + Android `versionCode` monotonic | `package.json` + `app.config.ts` + Gradle, bumped by `scripts/bump-mobile-version.mjs` (also `--dry-run`/`--github-output`) |
| EAS builds | `appVersionSource: remote`, `autoIncrement` on preview/production; `runtimeVersion.policy: appVersion` (OTA updates only within same native version) | `eas.json` per app |
| API | Image tag = 12-char git SHA (`bocardo-api:<sha>`), `X-Bocardo-Release: <colour>-<sha>` on every response; contract `1.0.0` in OpenAPI info | git SHA at deploy |
| Admin | Image tag from deploy input/SHA (compose `IMAGE_TAG`) | git SHA at deploy |
| Git history | Conventional-style subjects (`feat(admin): …`, `fix(mobile): …`, `perf: …`, `chore(mobile): release … [skip ci]`) — changelog = `git log` | — |

## API releases (production VPS)

Trigger: push to `main` touching `api/**` or `deploy/**` (or manual *API · deploy* with any ref).
Pipeline: GitHub-hosted verify (typecheck/lint/unit tests) → optional DB migrate → VPS runner
builds image (`api/Dockerfile`, pnpm-store cache mount) → blue/green switch (idle colour gated on
`/health` + `/health/ready`, Caddy reload, public TLS verification, old colour drained). Zero
downtime; two versions coexist safely **because** of outbox `SKIP LOCKED` claiming, Redis watchdog
locks, and QStash jobs (requires real Upstash). Rehearse/operate via *API · ops* (status / rollback
/ redeploy / logs) — no SSH needed. Full mechanics: [deployment-vps.md](deployment-vps.md).

Checklist:

- [ ] Migrations expand-compatible (additive first); `RUN_DB_MIGRATIONS` history aligned
- [ ] `pnpm openapi` regenerated + committed if DTOs changed; contract-compatible with **running** clients (additive preferred)
- [ ] CI verify green (typecheck, lint, unit tests)
- [ ] Post-deploy: `curl https://api.bocardo.in/health/ready` 200 + `X-Bocardo-Release: <colour>-<sha>` matches; smoke a COD order if lifecycle touched
- [ ] Rollback path known (*API · ops → rollback*, ~30 s, previous image retained; newest 5 images kept)

## Admin releases

Trigger: push to `main` touching `admin-panel/**` (+ admin compose/script/Caddyfile). Verify
(typecheck — `next typegen && tsc` — lint, standalone build) → VPS build → container swap behind
Caddy (`admin.bocardo.in`). Public env (`NEXT_PUBLIC_*`) is inlined at build time from GitHub vars:
changing API/Supabase/Maps/PostHog/Sentry DSN values requires a rebuild, not just a restart.
Post-deploy check: `GET /api/health` → `{ok:true}`; sign-in round-trip via `/auth/callback`.

## Mobile releases (Android APKs)

Primary automated path — `mobile-release.yml` on push to `main` touching any app (its own bump
commit carries `[skip ci]` to avoid loops):

1. **Prepare:** detect changed apps, bump patch + `versionCode` via `scripts/bump-mobile-version.mjs`, commit to `main`.
2. **Build (per app matrix):** Expo prebuild + Gradle release APK with phone ABIs only + compressed
   native libs (`ANDROID_APK_RELEASE=1` → `sideloadApkOptions` in `app.config.ts`; see
   [apk-size-audit.md](apk-size-audit.md)). Release env must be present (EAS/GitHub vars) — the job
   refuses to build production APKs without the release key.
3. **Gates (fail = nothing published):** `apksigner verify --print-certs` signer count == 1, signer
   == release cert, ≠ public RN debug key; ABIs contain `arm64-v8a` and **no** `x86/x86_64`; size ≤ 100 MB.
4. **Publish:** `deploy/scripts/publish-apk.sh` hosts APKs (VPS `/srv/releases`, optional R2 bucket
   + `APK_PUBLIC_BASE_URL` when vars set) and registers the release in `app_config` — installed
   apps then show the update prompt; `force=true` (manual input) raises the blocking floor.

Manual/alternate paths:

- **EAS cloud builds:** `eas build -p android --profile preview|production` (production = AAB for
  Play). Firebase config files + signing via EAS credentials/secrets; `EXPO_PUBLIC_*` from EAS env.
- **Test builds (no release):** *Mobile · test APKs* workflow on `launch/**`/`test-build/**`
  branches — debug-signed arm64 APKs as artifacts, nothing published.
- **JS-only fixes:** `eas update` (OTA) within the same `runtimeVersion` (appVersion policy) — no
  store/VPS APK needed for pure JS changes.

Checklist:

- [ ] No native dependency/config change smuggled into an OTA-only push (runtimeVersion mismatch)
- [ ] `pnpm gen:api` current if API changed; `typecheck`/`lint` green
- [ ] Release signing secrets present in CI/EAS (job aborts loudly otherwise — never ship debug-signed)
- [ ] After publish: install the hosted APK over the old version, sign in, run the smoke journey ([10](10-testing-qa.md#manual-qa-journeys-minimum-smoke-per-change-type))
- [ ] Force-update only with a tested build + release notes (`force`, `release_notes` manual inputs)

## Coordinated (multi-surface) releases

Order matters when a change spans API + clients:

1. **API first, expand-compatible** (old + new code both work on the schema) — blue-green overlap covers the switch.
2. **Regenerate clients** in every affected app/console; ship mobile via OTA if JS/client-only, APK/AAB if native.
3. **Admin** anytime after API (it tolerates older APIs only if endpoints are additive — otherwise deploy API first).
4. **Contract step (migration 2)** only after all clients ≤ previous version are gone (force-update floor raised).

## Rollback

| Surface | Rollback |
|---|---|
| API | *API · ops → rollback* (previous or named tag; blue-green, ~30 s, no rebuild). Schema rollbacks must be expand-compatible — never `db reset` in prod; forward-fix with a new migration |
| Admin | Re-run *Admin · deploy* with `ref=<previous sha>` |
| Mobile APK | Publish the previous versionCode as a new patch bump (Android cannot downgrade in place); raise `min_app_version` floor back to the bad version **off** users via console Settings, or use OTA revert (`eas update:republish`/rollback channel) for JS-only faults |

## Release notes

Keep them short and user-facing in the publish inputs (`release_notes` → in-app prompt) and factual
in commits (`feat/fix(scope): summary`). Operational releases (config-only via *API · ops →
redeploy*) need no notes — just the audit trail in Actions + `releases.log`.
