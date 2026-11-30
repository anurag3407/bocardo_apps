# Runbook

## Environments & secrets

| Service | Where the secret goes |
|---|---|
| Supabase URL / anon key | apps (`EXPO_PUBLIC_*`, `NEXT_PUBLIC_*`) |
| Supabase service-role key, `DATABASE_URL` (pooler, port 6543) | `api/.env` only |
| Upstash Redis + QStash (token, signing keys) | `api/.env` |
| Firebase service account (base64) | `api/.env`; `google-services.json` / `GoogleService-Info.plist` per app as EAS file secrets |
| Mapbox public token | apps; secret token only if your Mapbox account requires it for SDK downloads |
| Razorpay key id / secret / webhook secret | `api/.env`; webhook URL: `POST {API}/webhooks/razorpay` |
| `APP_SECRET` (delivery OTP derivation) | `api/.env` — rotating it changes OTPs of in-flight orders |
| `DEPLOY_SECRET` (release publishing) | `api/.env`; must differ from `APP_SECRET`. `write-config.sh` generates one on the VPS if absent |
| `REQUIRE_ADMIN_MFA` | defaults to **true** in strict production; every admin API call needs an AAL2 (TOTP) session. The login screen offers TOTP enrollment |

`NODE_ENV=production` (without `ALLOW_DEV_FALLBACKS`) refuses to boot with any in-memory/mock fallback, a mock payment provider, direct dialling, log SMS, or an admin session without MFA. `ALLOW_DEV_FALLBACKS` is parsed strictly: the string `"false"` is false, not true.

## SMS: TRAI DLT registration (India, before launch)
Indian operators silently drop SMS that are not DLT-registered. One-time, takes ~1–2 weeks:
1. Register the company as a **Principal Entity** on an operator DLT portal (Jio, Airtel, Vi or BSNL — one is enough). → `DLT_PRINCIPAL_ENTITY_ID`
2. Register a 6-character **header** (sender ID), e.g. `BOCRDO`, category *Transactional/Service*. → `SMS_SENDER_ID`
3. Register the **content template** (category *Service Implicit*, type OTP), exactly:
   `{#var#} is your Bocardo login code. Do not share it with anyone. - Bocardo`  → `DLT_OTP_TEMPLATE_ID`
4. Link the header and template to your SMS provider (MSG91) as the telemarketer; create the MSG91 OTP template with the same text. → `MSG91_OTP_TEMPLATE_ID`
5. Supabase → Auth → Hooks → **Send SMS** → HTTPS `{API}/webhooks/auth/send-sms`, copy the secret → `SUPABASE_SEND_SMS_HOOK_SECRET`. Set `SMS_PROVIDER=msg91`.

## SMS OTP: mobile login vs the Supabase Send-SMS hook

The mobile apps send the OTP through **Firebase Phone Auth** (Play Integrity / App Attest on the
device), then exchange the Firebase ID token at `POST /auth/firebase-phone`. The API verifies a
limited-use Firebase **App Check** token when `OTP_HUMAN_CHECK=required`, checks that the token was
issued by the phone provider, and only then mints a Supabase session. Firebase's own per-device,
per-phone and per-project quotas are the spend guard on this path; the country allowlist runs
before the session is minted, but only after Firebase has sent the SMS.

The Supabase hook path below applies to **web/other Supabase-generated OTPs**: the client calls
`POST /auth/otp-ticket`, Supabase generates the OTP and calls `POST /webhooks/auth/send-sms`; the
API forwards it only for a ticketed number (atomic single-use ticket, per-phone/per-IP limits, and
an hourly SMS budget enforced at send time).

1. **Hook (Supabase)** → Authentication → Hooks → **Send SMS** → HTTPS, URI
   `https://api.bocardo.in/webhooks/auth/send-sms`, generate the secret (`v1,whsec_…`) and put the
   **same** value in the API env as `SUPABASE_SEND_SMS_HOOK_SECRET` — the dedicated GitHub secret of
   that name, which `deploy/scripts/write-config.sh` upserts into `api.env` on deploy — then
   redeploy. This is the switch that bypasses Supabase's own SMS provider: with the hook on, Twilio
   Verify is never called, and with the hook off, the ticket gate is never used.
2. **Sender (API)**:
   * *Testing, no SMS spend* — `SMS_PROVIDER=log` + `DEV_OTP_WEBHOOK_URL=https://ntfy.sh/<private-topic>`:
     the code is written to the API log and pushed to ntfy/Discord/Slack. Confirm the host can reach
     the sink first: a container without egress to it records `failed … ETIMEDOUT` in
     `otp_send_log` and Supabase returns a 500. In that case use Supabase **test OTP numbers**
     instead (`Authentication → Providers → Phone → Test OTP`, e.g. `919999900001=123456`); they
     bypass delivery entirely and are the fastest way to test the apps.
   * *Real users* — `SMS_PROVIDER=msg91` with the DLT + MSG91 template ids above.
   * *Twilio Verify* — only works for numbers added as verified testers on a trial account
     (error 21608 otherwise); India also needs DLT. Upgrade before relying on it.

Verify with `select outcome, provider, count(*) from public.otp_send_log group by 1, 2;` — a missing
row means the hook never reached the API (wrong/empty secret); `blocked_no_ticket` means the client
skipped the ticket call. Local demo phones still use `[auth.sms.test_otp]` in
`api/supabase/config.toml` (code `123456`).

## Firebase App Check
1. Firebase console → App Check → register the three Android apps with **Play Integrity** (add the Play signing SHA-256) and the iOS apps with **App Attest** (DeviceCheck fallback).
2. Dev builds use the debug provider: put the debug token from the device log in the console and in `EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN`.
3. Set `OTP_HUMAN_CHECK=required` on the API (production refuses `optional`).
4. A future customer **website** sends a Cloudflare Turnstile token in `turnstileToken` instead (`TURNSTILE_SECRET_KEY`).

## Masked calling
* **Exotel** (recommended in India): buy an ExoPhone, set `TELEPHONY_PROVIDER=exotel` + `EXOTEL_*`. Exotel rings the caller first, then bridges; both see the ExoPhone.
* **Twilio**: `TELEPHONY_PROVIDER=twilio` + `TWILIO_*` (Indian numbers need a registered caller ID).
* Set `TELEPHONY_WEBHOOK_TOKEN`; status callbacks arrive at `{API}/webhooks/telephony/:provider?token=…`.
* Calls are capped at 10 minutes and only allowed while the order is active (see `calls/call-policy.ts`).

## Rider phones (battery)
* The rider app requests `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. Google Play allows it for apps whose core
  function needs background location (delivery): declare it in the Play Console's sensitive-permissions form
  together with the background-location declaration and a short video of the trip flow.
* Support script for riders whose tracking freezes: Profile → Duty screen shows "Keep Bocardo running";
  tap both buttons (battery + autostart) and lock Bocardo in the recent-apps tray on MIUI/ColorOS.

## Supabase project setup (production)
1. `supabase link --project-ref …` then `supabase db push` (migrations).
2. Auth → Hooks → enable **Custom access token** → `public.custom_access_token_hook`.
3. Auth → Providers → Phone: configure MSG91/Twilio. Email: enable for admins; enforce MFA (TOTP).
4. Realtime → enable private channels ("Allow public access" off).
5. First admin: sign in once with email, then in SQL:
   `update profiles set roles = '{admin}', admin_role = 'super_admin' where email = '…';`
   Further admins are granted from the console (Settings).

## Deploy
* **API**: push to `main` → GitHub Actions builds `api/Dockerfile` on the VPS and releases it blue-green
  with zero downtime; rollback/redeploy/status from Actions → *API · ops*. Setup and operations:
  [deployment-vps.md](deployment-vps.md). Stateless; scale horizontally. Health: `/health` (liveness), `/health/ready` (readiness, 503 if DB down).
  QStash must reach `{API_PUBLIC_URL}/internal/jobs/:name`.
* **Admin**: Vercel (`admin-panel`), env from `.env.example`.
* **Mobile**: `eas build --profile production` per app; JS-only fixes via `eas update`.
  After an API contract change: `pnpm gen:api` in each consumer, typecheck, ship.

## Common operations
| Situation | Action |
|---|---|
| Rain / demand spike in an area | Console → Zones → raise surge or enable rain mode |
| Order stuck "searching" | Console → Orders → "No rider" tab; reassign or cancel |
| Rider SOS / silent rider alerts | Console → Live ops alert feed |
| Approve new restaurant / rider | Console → Restaurants / Riders → Pending |
| Rider deposits COD cash | Console → Riders → Cash deposit |
| Weekly payouts | Console → Payouts → Run payout cycle → transfer → Mark paid |
| Force app update | Console → Settings → `min_app_version` |
| Tune dispatch (radius, timeouts) | Console → Settings → `dispatch` (picked up within 60 s) |
| "OTP requests blocked" spikes / budget alert | Likely SMS pumping: check `otp_send_log`, lower `otp.hourlyBudget`, confirm App Check enforcement |
| Make doorstep photo optional (e.g. a city with poor data) | Console → Settings → `delivery.proofPhotoRequired = false` |

## Housekeeping (pg_cron, inside Postgres)
Processed outbox rows > 7 days, location pings > 90 days and webhook ids > 30 days are pruned nightly;
expired busy mode is cleared every minute.
