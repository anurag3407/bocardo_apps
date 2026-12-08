# 09 — Security & compliance

Security posture is implemented in code (guards, hooks, env validation), not policy prose — this
document explains the mechanisms and where to verify them. Setup procedures for SMS/App Check/
Supabase hooks: [runbook.md](runbook.md). Threat/edge-case catalogue: [edge-cases.md](edge-cases.md).

## Authentication flows

| Flow | Mechanism |
|---|---|
| Mobile phone sign-in (primary) | Firebase Phone Auth on device (Play Integrity/App Attest via App Check) → client sends Firebase ID token to `POST /auth/firebase-phone` → API verifies Firebase token (+ limited-use App Check token when `OTP_HUMAN_CHECK=required`, + phone-provider issuance, + country allowlist) → mints Supabase session |
| Supabase-generated OTP (web/other) | Client obtains single-use 3-min ticket from `POST /auth/otp-ticket` (App Check token or Cloudflare Turnstile) → Supabase Auth generates OTP → Send-SMS hook calls `POST /webhooks/auth/send-sms` → API sends **only** for ticketed numbers, subject to per-phone/per-IP limits and hourly budget breaker. Hook signature verified (Standard Webhooks HMAC + timestamp tolerance) |
| Console sign-in | Google provider, invited admins only (`before_user_created_hook`, migration 0010); locally email/password demo admin. No TOTP step (removed 2026-12-04) |
| Session tokens | Supabase JWTs with `app_roles`/`admin_role` claims stamped by Postgres `custom_access_token_hook`; API verifies locally against project JWKS (legacy HS256 secret only for old projects). Refresh-token rotation on |

Authorization: `AuthGuard` (global) resolves the actor; ownership checks per resource (customer owns
address/order; partner via `restaurant-access.service` member roles; rider owns trip); admin via
`@Can(permission)` + DB re-read (≤30 s cache) so blocking/revocation bites within a minute.
Admin page gates in the console are cosmetic — the API is authoritative ([08](08-admin-console.md)).

Console edge gate: `admin-panel/src/proxy.ts` refreshes cookies and redirects non-admins; public
paths enumerated there (`/api/health`, legal pages, telemetry `/ingest`/`/monitoring`).

## API & data-layer controls

- **API-only data access:** since migration 0007, `anon`/`authenticated` hold no grants on public
  tables/sequences (default privileges revoked too); apps use Supabase for Auth, Realtime, Storage
  only. RLS on `realtime.messages` authorizes private broadcast topics (`order:`, `restaurant:`,
  `rider:`, `user:`, `admin:ops:`, `admin:approvals`) via `can_view_order()` /
  `is_restaurant_member_text()` helpers — policies dropped for tables in 0007 remain defense-in-depth.
- **Money/state safety:** server-side quotes only; `Idempotency-Key` replay (24 h); row locks +
  `from`-state guards in `OrderWorkflow` (second device gets `ORDER_STATE_CHANGED`); unique
  one-accepted-offer index + Redis offer locks; conditional coupon redemption
  (`UPDATE … WHERE used_count < max_uses`); refunds capped at captured amount
  (`REFUND_EXCEEDS_PAYMENT`); provider signatures verified before any state change (Razorpay HMAC,
  webhook dedupe by event id); late captures auto-refunded.
- **Rate limiting:** global guard + per-route limits (delivery OTP attempts, call frequency
  6/10 min/user/order, OTP per-phone 3/10 min & 10/day, per-IP 10/h, global hourly SMS budget
  breaker with ops alert). Limiter fails **open** if Redis is down (availability over strictness;
  DB locks still protect correctness).
- **Input validation:** Zod DTOs on every endpoint (`ZodValidationPipe`); serializer interceptor
  strips undeclared response fields.

## Phone-number privacy & calling controls

Personal numbers never appear in API responses for customer/rider/restaurant parties. Contact is
via in-app WebRTC (numbers never shared) or the legacy masked PSTN bridge (platform number dialled
to both sides). `call-policy.ts` (unit-tested): customer↔rider and either↔restaurant only while the
order is active (+30 min grace; restaurant→customer stops at pickup); 10-minute hard cap; every call
written to `call_logs` for dispute evidence. TURN credentials are short-lived HMAC
(`TURN_CREDENTIAL_TTL_S`, default 3600 s); coturn denies private/link-local/metadata peer ranges
(SSRF guard in `deploy/compose/turn.compose.yml`).

## OTP/SMS abuse defences (toll-fraud)

Layered: device/browser attestation ticket (required in prod) → country allowlist (default India,
`app_config.otp.allowedCountryCodes`) + Indian mobile-prefix check → per-phone/per-IP limits →
global hourly budget circuit breaker → `otp_send_log` monitoring in the console overview.
`otp-rules.ts` (signature verification) and `otp.service.ts` (budget) are unit-tested. Production
requires `OTP_HUMAN_CHECK=required` and a real sender (MSG91/DLT or Twilio): with
`SMS_PROVIDER=log` + `DEV_OTP_WEBHOOK_URL`, anyone who can read the webhook can sign in as anyone —
the deployment checklist (§9a) tracks removing dev fallbacks before real users
([deployment-vps.md](deployment-vps.md#9a-security-hardening-checklist-audit-2026-12-03)).

## Fail-fast configuration

`api/src/config/env.ts` refuses production boot on: missing provider keys, mock payments (unless
explicit `ALLOW_MOCK_PAYMENTS` for staging), log SMS, direct-dial telephony, `OTP_HUMAN_CHECK=
optional`, `DEPLOY_SECRET == APP_SECRET`, or short `APP_SECRET`. Booleans parse strictly
(`"false"` ≠ true). The API also never reports OTP plumbing on the public `/health/ready`.

## Secrets handling

| Secret class | Lives in | Never in |
|---|---|---|
| DB URL/password, service-role key, `APP_SECRET`, `DEPLOY_SECRET`, provider keys (Razorpay, Maps server key, Upstash, QStash signing keys, Firebase service account, TURN secret, SMS keys, webhook secrets) | `api/.env` locally; host `/opt/bocardo/shared/api.env` (600) from GitHub `API_ENV_FILE` secret on VPS; Render env for staging | Git, client bundles, mobile `EXPO_PUBLIC_*` |
| Public client keys (Supabase anon key, Maps Android/console keys, PostHog project key, Sentry DSNs) | App `.env`/EAS env/GitHub vars (they ship in bundles by design; restrict by package/SHA-1/IP/referrer in provider consoles) | — |
| Signing keys (Android release keystore, EAS credentials, GitHub deploy secrets) | EAS/GitHub secrets + `deploy/scripts/write-config.sh` upserts | Repo (CI verifies APK signer == release cert; debug-key APKs are rejected) |
| Sentry org token | GitHub secret; BuildKit secret at admin build | Image layers/logs |

Rules: `.env*` and `firebase-service-account*.json` are git-ignored; `API_ENV_FILE` values must
avoid `$` (Compose interpolation) and comment lines are stripped (one once carried the DB
password — rotation tracked in the hardening checklist); rotate `APP_SECRET` only with awareness
that in-flight delivery OTPs change; DB password rotation updates both `API_ENV_FILE` and
`SUPABASE_DB_URL`. Self-hosted runner ⇒ repo must be private (§0 of deployment doc).

## Privacy & compliance (DPDP Act 2023)

- **Consent:** analytics opt-in (equal-weight Allow/Essential-only), append-only `consent_records`
  (salted IP hash, policy version), denormalised `profiles.analytics_consent`; PostHog starts only
  after opt-in and tears down on opt-out; Sentry account-id attached only with consent. Policy
  version bumps (`POLICY_VERSION` per client + `CONSENT_POLICY_VERSION` API) re-prompt everyone.
  Never collected: phone numbers, names, addresses, request bodies, OTPs, replays/screenshots
  ([telemetry.md](telemetry.md#3-consent-model-dpdp-act-2023)).
- **Data minimisation:** contact numbers exposed only while an order is active; GPS breadcrumbs
  pruned at 90 days; delivery-proof photos in private storage (signed URL, 1 h, for disputes);
  console data explorer redacts `*_hash|*token*|*secret*|*otp*|*password*` columns and audits exports.
- **Account deletion:** `DELETE /me` (and public intake `POST /public/deletion-request`) anonymises
  personal data, sets `deleted_at`; orders/ledger retained for finance/audit; refused during an
  active order. Blocked users are rejected on next token refresh (`is_blocked`).
- **Location:** rider GPS is job-necessary tracking with adaptive sampling; mock/plausible-jump
  (>200 km/h, >60 s future) points rejected and flagged. App privacy manifests declare data types
  per platform (`app.config.ts`).
- **India SMS regulation:** DLT principal entity + sender header + OTP template registration is a
  launch prerequisite (procedure in [runbook.md](runbook.md#sms-trai-dlt-registration-india-before-launch)).

## Audit & accountability

Every admin mutation writes `audit_logs`; releases recorded in `state/releases.log` +
`X-Bocardo-Release` header; OTP outcomes in `otp_send_log`; order admins see the full
`order_events` timeline. Access reviews: console `/admins` + `/audit` (finance/super_admin).

## Secure-change checklist (for PR authors/reviewers)

- [ ] No new secret in code/logs/tests; config via env with prod fail-fast if sensitive
- [ ] New endpoint: auth decorator correct, ownership/permission check, Zod DTO, rate limit considered
- [ ] New webhook: signature verification + dedupe + idempotent handler
- [ ] New client field: no phone/PII leak; check response serializer output
- [ ] Money path: integer paise, idempotency key, refund caps, outbox (not inline side effects)
- [ ] Dependency bumps: Dependabot-pinned actions; `pnpm install --frozen-lockfile` clean
