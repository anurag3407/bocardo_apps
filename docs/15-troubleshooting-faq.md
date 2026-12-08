# 15 — Troubleshooting & FAQ

Deep references: [deployment-vps.md §10](deployment-vps.md#10-troubleshooting),
[runbook.md](runbook.md), [edge-cases.md](edge-cases.md). Ordered by where you hit the problem.

## Local setup

| Symptom | Cause → fix |
|---|---|
| Phone app loads nothing / network errors | `EXPO_PUBLIC_API_URL=localhost` on a physical device → set LAN IP (same Wi-Fi) or `--tunnel`; restart Metro (env is inlined at bundle time) |
| "Expo Go not supported" / crash on launch in Expo Go or web | Expected — use a dev build (`pnpm android/ios` or EAS development APK). `localhost:8081` JSON manifest in Chrome is Metro, not the app |
| API boots but DB calls fail | `DATABASE_URL`/service-role key wrong → copy from `npx supabase status` into `api/.env`; ensure `npx supabase start` is running |
| `/docs` 404 | Swagger off in production modes (`API_DOCS_PUBLIC`); locally it serves at `:4000/docs` |
| Admin stuck on login | Seed/demo admin missing (`db reset`), or claims lack admin role → local demo `admin@bocardo.app`; `proxy.ts` is optimistic, API decides |
| Seed/demo OTP rejected | Wrong app's number, or `config.toml` test_otp changed → +91 99999 00001/2/3 with `123456` (local stack only) |
| Port already in use | API 4000 / admin 3000 / Supabase 54321-23 → stop the other process/stack |

## Auth & OTP

| Symptom | Cause → fix |
|---|---|
| No SMS arrives locally | By design for demo numbers (test OTP). For real numbers locally: log sender + `DEV_OTP_WEBHOOK_URL`, or Supabase test numbers |
| `blocked_no_ticket` in `otp_send_log` | Client skipped `POST /auth/otp-ticket` (or hook secret mismatch — a missing log row entirely means the hook never reached the API) |
| Hook returns 500 / `failed … ETIMEDOUT` | Host/container can't reach the dev webhook sink → use test OTPs, or fix egress; check `SUPABASE_SEND_SMS_HOOK_SECRET` matches dashboard (`v1,whsec_…`) |
| App Check rejects dev builds | Register the debug token from the device log (`EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN`) in Firebase console; release builds need Play Integrity (release SHA-256) / App Attest |
| Login works, API 401s | Stale/erroring session → sign out/in; check `SUPABASE_URL` matches the project that minted the token (JWKS verify) |
| Unregistered SMS silently dropped (India) | DLT template/header not registered or `SMS_SENDER_ID`/template IDs not linked in MSG91 — follow [runbook DLT steps](runbook.md#sms-trai-dlt-registration-india-before-launch) |
| Twilio error 21608 | Trial accounts only send to verified numbers — upgrade or use MSG91 |

## Orders, dispatch & tracking

| Symptom | Cause → fix |
|---|---|
| Quote says restaurant closed despite "open" | Hours incl. past-midnight logic, busy mode, or zone/radius — check `restaurant-availability` + console outlet state; quote **and** placement both check |
| `QUOTE_EXPIRED` / `QUOTE_ALREADY_USED` | 5-min single-use quote → app re-quotes automatically (`use-quote`); slow checkout >5 min re-quotes too |
| Order stuck `SEARCHING`/`FAILED` | Console → Orders *No rider*: rider pool (fresh GPS/KYC/COD-limit filters), radius widening state; watchdogs re-kick every minute — persistent = no eligible riders |
| Rider never receives offer | Duty off, stale GPS (>15 min auto-offline), KYC unapproved, COD cash limit reached, or background-killed app (battery setup card) |
| Customer map stale | Realtime dropped → polling is the fallback (10–20 s); check rider upload path + Redis (`cache: degraded` on `/health/ready` still serves from DB) |
| GPS points rejected | Mock location, >200 km/h jump, or >60 s future timestamp — server clock governs; device clock skew is a known residual for countdown rendering |
| Delivery OTP mismatch loops | Rate-limited by design; ensure rider reads the OTP for *this* order (customer app / push at pickup). Rotating `APP_SECRET` invalidates in-flight OTPs |

## Payments & money

| Symptom | Cause → fix |
|---|---|
| Paid but order not placed | Webhook `payment.captured` places it — check Razorpay webhook URL (`{API}/webhooks/razorpay`) + `webhook_events` dedupe rows; client verify is the second path |
| Double charge/refund fears | Capture is idempotent by event id; refunds execute via outbox (8 attempts) — check `refunds` rows before manual action |
| Refund stuck `pending` | Outbox retries with backoff; inspect `refunds` + provider response; support/finance can re-drive via console after cause fixed |
| `REFUND_EXCEEDS_PAYMENT` | Pending refunds already reserve the amount — wait for settlement or adjust |

## Calling & maps

| Symptom | Cause → fix |
|---|---|
| Calls never ring a killed app | FCM data push requires token registration (`/me/devices`) + notification permission; check `device_tokens` |
| Call connects one-way / fails on carrier NAT | TURN relay missing/misconfigured (`TURN_SECRET` mismatch between API and `turn.env`, firewall 3478+49160-49400) — peer-to-peer only otherwise |
| `USE_IN_APP_CALLING` error | Legacy `POST /orders/:id/calls` used while `TELEPHONY_PROVIDER=none` — client should use VoIP endpoint |
| Map blank / quota errors | Key restrictions (IP for server, package+SHA-1 Android, referrer console), or daily SKU cap hit → API degrades to Mapbox/haversine by design; raise caps from usage, check GCP guardrails |
| Address search pricey | Sessions must end in Place Details to bill once per session — ensure the app sends one `sessionToken` per search |

## Rider device issues (OEM Android)

Budget OEMs (Xiaomi/Vivo/Oppo/OnePlus/Huawei) kill background tracking. Fix path shown in-app
(Profile/Duty "Keep Bocardo running"): disable battery optimisation for Bocardo, allow autostart,
lock the app in recents. Server backstop: auto-offline after 15 min silent, ops alert after 3 min
mid-trip, auto-reassign after 6 min pre-pickup. Play Console declarations (background location +
`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` justification video) are release prerequisites
([runbook](runbook.md#rider-phones-battery)).

## Deploys & releases

| Symptom | Cause → fix |
|---|---|
| Deploy stuck "Waiting for a runner" | Runner offline → provider console: `sudo systemctl status 'actions.runner.*'`, re-run `install-runner.sh` with a fresh token |
| `crashed during startup` | Env validation — logs name the variable (e.g. `RAZORPAY_KEY_ID: required in production`); fix `API_ENV_FILE`, re-run. Nothing went live |
| `/health/ready` 503 after deploy | Wrong `DATABASE_URL` or Supabase paused (free tier) — gate keeps old colour serving |
| First-release `public check failed` | DNS not pointing at VPS, or provider firewall blocks 80/443 (in addition to `ufw`); check `docker logs bocardo-caddy` |
| Build killed / exit 137 | OOM during image build — confirm swap (`swapon --show`) or resize to 4 GB |
| Disk filling | `docker system df`; deploys prune images/build cache weekly; `docker builder prune -af` as last resort |
| APK gate failure (signer/ABI/size) | Release key secrets missing/mismatched, emulator ABIs crept back, or >100 MB (compression off) — see [12](12-release-management.md#mobile-releases-android-apks); never bypass by shipping debug-signed |
| OTA update "not found" | `runtimeVersion` (appVersion policy) mismatch — native change needs a new build, not `eas update` |

## FAQ

**Why does each app have its own copy of `core/`?** Deliberate (ADR-0004): independent release
trains outweigh triplicated fixes at this size; the generated API client keeps contracts honest.

**Why integer paise?** Floats drift on money; paise integers make quotes, ledger, and refunds exact
and auditable (settlement sums to zero, unit-tested).

**Why does the API refuse to boot in production without real providers?** So a misconfigured deploy
can never silently serve mock payments/log SMS/direct dialling to real users — blue/green keeps the
old colour live while the new one fails its gates.

**Can clients read Postgres directly?** No — grants revoked (migration 0007). API for data,
Supabase for Auth/Realtime/Storage only.

**What if Redis/QStash/Mapbox/Realtime is down?** Designed degradation: DB fallbacks for rider
positions, watchdogs cover lost timers, haversine ETAs, polling covers realtime. Correctness is
held by DB row locks.
