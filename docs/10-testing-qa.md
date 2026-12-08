# 10 — Testing & QA

## Strategy

Pure domain logic carries the risk in Bocardo (pricing, state machine, dispatch scoring,
settlement, policies), so it is extracted into pure modules with exhaustive unit specs. I/O-heavy
services are exercised by one end-to-end lifecycle test against the local stack plus CI gates
(typecheck/lint/build) on every deployable. There is no UI test suite — manual QA journeys below
are the UI safety net.

## Unit tests (API): 31 spec files

Run: `cd api && pnpm test` (Jest, `rootDir: src`, `*.spec.ts`). All offline — no network/DB.

| Area | Specs | Covers |
|---|---|---|
| Order lifecycle | `orders/domain/order-state-machine.spec.ts`, `cart-validation.spec.ts`, `orders.service.spec.ts` | Legal/illegal transitions, cancel rights, cart/add-on/stock validation |
| Pricing & money | `pricing/pricing.calculator.spec.ts`, `finance/settlement.spec.ts` | Zone fees/surge/rain/free-delivery; double-entry sums to zero |
| Dispatch | `dispatch/domain/scoring.spec.ts`, `dispatch/rider-pool.service.spec.ts` | Score weights (ETA 55/acceptance 20/idle 15/rating 10), candidate filters |
| Catalog | `catalog/recommendation-scoring.spec.ts`, `restaurant-availability.spec.ts` | Home-feed ranking; open/busy/pause/hours incl. past-midnight |
| Calls | `calls/call-policy.spec.ts`, `ice-servers.spec.ts`, `voip.service.spec.ts` | Who-may-call-whom matrix, grace window, ICE/TURN credential shaping |
| OTP/security | `otp/otp-rules.spec.ts`, `otp.service.spec.ts`, `config/env.spec.ts`, `common/rate-limit/rate-limit.guard.spec.ts`, `admin/admin-data.dto.spec.ts` | Ticket/allowlist/budget rules, webhook HMAC, strict prod env, limiter, data-explorer redaction queries |
| Onboarding | `partner/partner-onboarding.spec.ts`, `riders/rider-onboarding.spec.ts` | Application validation, resubmit rules |
| Geo | `common/utils/geo.spec.ts`, `infra/geo/google-geo-provider.spec.ts`, `caching-geo-provider.spec.ts`, `maps/maps.service.spec.ts`, `admin/admin-geo.service.spec.ts` | Haversine/zone math, provider caching + budget caps, autocomplete sessions |
| Tracking | `riders/tracking.persist.spec.ts` | Breadcrumb throttle/persist behaviour |
| Platform | `platform/outbox/outbox.processor.spec.ts`, `notifications/notifications.service.spec.ts`, `platform/analytics/analytics.service.spec.ts`, `infra/kv/memory-kv-store.spec.ts`, `infra/push/fcm-push-sender.spec.ts` | Outbox claiming/backoff/dead-letter, push payloads, event dedupe, KV semantics |
| Users | `users/users-release.spec.ts` | Release publishing (APK registration) rules |

Mobile/admin have no spec suite except `rider-app/src/features/onboarding/onboarding-validation.test.ts`
(dates/validation). Their safety net is TypeScript (`strict` via `tsc --noEmit`) + ESLint + build.

## E2E test (API)

`api/test/order-lifecycle.e2e-spec.ts` (113 lines, Jest `test/jest-e2e.json`, `--runInBand`):
full COD lifecycle against the local Supabase stack (quote → place → accept → dispatch → pickup →
OTP delivery → settlement assertions).

```bash
cd api && npx supabase start && npx supabase db reset   # stack must be running
E2E=1 SUPABASE_ANON_KEY=… pnpm test:e2e                 # anon key from `npx supabase status`
```

## CI gates (what blocks a merge/release)

| Trigger | Workflow | Gates |
|---|---|---|
| Push `main` touching `api/**`/`deploy/**` | `api-deploy.yml` verify (ubuntu) | `typecheck` · `lint` · `pnpm test`; migrations-applied check when enabled; then VPS build+release |
| Push `main` touching `admin-panel/**` | `admin-deploy.yml` verify | `typecheck` (`next typegen && tsc`) · `lint` · `pnpm build` (standalone) |
| Push `main` touching any mobile app | `mobile-release.yml` | version bump → per-app Gradle release build → **APK signer must equal release cert** (debug key rejected) → ABI check (arm64-v8a present, no x86) → size ≤100 MB → publish to VPS (optional R2 mirror) |
| Push `launch/**`/`test-build/**` touching apps | `mobile-test-build.yml` | Changed-apps-only test APKs as run artifacts (no bump, no publish) |
| Weekly | Dependabot | GitHub Actions SHA pins |

Local equivalents (run all before PR):

```bash
cd api && pnpm typecheck && pnpm lint && pnpm test
cd customer-app && pnpm typecheck && pnpm lint      # × restaurant-app, rider-app
cd admin-panel && pnpm typecheck && pnpm lint && pnpm build
```

## Manual QA journeys (minimum smoke per change type)

| Change touches | Must manually verify |
|---|---|
| Checkout/cart/pricing | Quote reflects price/stock/coupon changes; stale quote re-quotes; COD ceiling; cross-restaurant cart prompt |
| Payments/refunds | Razorpay test payment → verify + webhook both place order once; kill app mid-payment; refund lands; late capture auto-refunds |
| Order lifecycle | Restaurant accept timeout (3 min) refunds; extend-prep shifts dispatch; cancel rights per actor; no cancel after pickup |
| Dispatch/tracking | Offer rings/expires 30 s; reject → next rider; GPS moves customer map; airplane-mode rider queues & replays points; silent rider alerts |
| Delivery proof | Photo required path blocks OTP-less delivery; undeliverable needs 10 min + photo; photo visible in console/customer app disputes |
| Calling | Call rings killed app (FCM), answer on one staff device only, TURN relay on strict NAT, policy blocks post-delivery calls |
| Auth/OTP | Demo OTP sign-in all apps; wrong OTP rate-limited; blocked user rejected; App Check debug token flow in dev build |
| Admin | Permission-hidden actions stay hidden **and** API rejects direct calls; audit log gains a row per mutation; zone edit reflects in quotes |

Use seeded accounts ([02](02-onboarding-local-development.md#demo-accounts-seeded-local-only)).

## Definition of done

- [ ] Unit/e2e tests added or updated for behaviour changes (pure rules in `domain/` + spec)
- [ ] `typecheck` + `lint` green in every touched component; `pnpm test` green for `api/`
- [ ] Contract regenerated (`pnpm openapi` + per-app `pnpm gen:api`) when DTOs change; no hand-edits in `generated/`
- [ ] Migration expand→contract safe; seed updated if demo data changes
- [ ] Docs updated ([04](04-api-contract.md) catalogue, [05](05-data-model.md), state machine/edge cases if lifecycle changes)
- [ ] Manual smoke journey for the touched surface performed and noted in the PR
- [ ] No secrets/PII added to code, logs, fixtures, or screenshots
