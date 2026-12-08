# 07 — Mobile apps

Three Expo apps with identical architecture, **copied not shared** (ADR-0004): each has its own
`package.json`/lockfile/env/native config and generates only the API client tags it uses. A change
in one app never forces a rebuild of another. Stack (all three): Expo SDK 58, React Native 0.88,
React 19.3, Expo Router 58, TanStack Query 5, Zustand 5, Firebase 27 (Auth/App Check/Messaging),
Supabase JS 2.118, Sentry, PostHog. Version `0.0.12` across apps at time of writing.

```bash
cd <app> && cp .env.example .env && pnpm install
pnpm android   # or pnpm ios — first run builds the dev client (native modules!); then `pnpm start`
pnpm gen:api   # regenerate src/core/api/generated from ../api/openapi.json (never hand-edit)
pnpm typecheck && pnpm lint
```

Expo Go and web cannot run these apps (Firebase, Maps SDK, Razorpay, WebRTC are native). Without a
local toolchain use EAS: `eas build -p android --profile development`, install, `pnpm start --lan`.

## Shared internal structure (all three apps)

```
src/app/            Expo Router routes only — thin files exporting a feature screen
  (auth)/           login + OTP verify        (tabs)/        main tab shell
  _layout.tsx       providers, session restore, background-task registration (rider)
src/features/<x>/   screens, components, hooks, stores for one feature (per-app map below)
src/core/
  api/              generated client + http-client.ts (Orval mutator) + api-error.ts
  auth/             supabase.ts, session-store.ts (Zustand), auth-actions.ts (phone OTP flow)
  security/         app-check.ts (Play Integrity / App Attest; debug token in dev)
  config/           env.ts — validated EXPO_PUBLIC_* values (release builds fail if missing/non-https)
  app-config/       use-app-config.ts — remote config + force-update gate data
  notifications/    push.ts — FCM registration, permission, foreground handling
  realtime/         use-realtime.ts — Supabase private broadcast subscriptions (+ polling fallback in features)
  maps/             delivery-map.tsx (provider-neutral), geocoding.ts (phone-first), map-types.ts
  calls/            voip-engine.ts, call-store.ts, call-audio.ts, start-call.ts (WebRTC + PSTN fallback)
  location/         current-location.ts (+ background-tracking.ts in rider app)
  query/            query-client.ts (TanStack defaults)
  storage/          kv.ts (device KV / session) (+ document-upload.ts in partner/rider)
  telemetry/        consent-store.ts + ConsentSheet, telemetry.ts (track()), TelemetryEffects
  preferences/      preferences-store.ts (veg mode, units…)
src/ui/             design tokens + primitives (Text, Button, Card, Input, Screen, Badge, Icon…)
src/lib/            pure formatting helpers
assets/             images, sounds (ringer), icons    firebase/  google-services.json (git-ignored)
app.config.ts       Expo config: bundle ids, permissions/privacy manifests, release signing
eas.json            build profiles (development/preview/production)
```

State rules: server state in TanStack Query (generated hooks); client/UI state in Zustand stores
per feature (cart, session, calls, location); device persistence via `core/storage/kv.ts`.
Realtime is an optimisation — every live screen also polls (see each feature below), because
networks drop.

## customer-app (Bocardo, `app.bocardo.customer`)

Routes: `(auth)/login|verify`, `(tabs)/` home·search·orders·account, `restaurant/[id]`,
`addresses/`, `cart`, `order/[id]`, `settings/icon` (dynamic app icon), `support/new`.
Short guide: [`customer-app/README.md`](../customer-app/README.md).

| Feature | Files | Notes |
|---|---|---|
| home | `HomeScreen`, `RestaurantCard/Tile` | Home feed + nearby; veg mode; delivery-location store drives serviceability |
| restaurant | `RestaurantScreen`, `MenuItemRow`, `ItemOptionsSheet` | Dish customisation (variants/add-ons); cross-restaurant cart guard prompts replace |
| cart | `cart-store`, `use-quote`, `CheckoutScreen`, `CouponsSheet`, `PaymentMethodSheet`, `verify-payment` | Cart is on-device; **every change re-quotes server-side** (`use-quote`); Razorpay checkout via `core/payments` |
| orders | `OrdersScreen`, `OrderScreen`, `RateOrder`, `status-copy` | Live tracking map + guide line (drawn locally, no Directions API), delivery photo shown post-delivery, rating |
| location | `delivery-location-store`, `use-ensure-location` | Current-location → address resolution (phone geocoder first) |
| account/addresses/support | account, addresses CRUD, tickets | Seeds demo address default |

Extras vs siblings: Razorpay (`react-native-razorpay`), dynamic app icon
(`@mozzius/expo-dynamic-app-icon`, patched via `patches/`), `expo-sqlite` session persistence.

## restaurant-app (Bocardo Partner, `app.bocardo.restaurant`)

Routes: `(auth)/`, `(onboarding)/`, `(tabs)/` board·menu·outlet·earnings, `order/[id]`, `history`,
`menu/item`, `support/new`. Guide: [`restaurant-app/README.md`](../restaurant-app/README.md).

| Feature | Notes |
|---|---|
| orders | `OrdersBoardScreen` rings until handled (`use-ringer`), **screen kept awake**, 10 s polling + `restaurant:<id>` realtime; accept w/ prep, reject, ready, extend-prep, cancel; order detail + call actions |
| menu | Item/category CRUD, variants/add-on options editor, stock toggles (item/variant/add-on) |
| outlet | Open/close, busy mode, opening hours editor; `selected-restaurant` multi-outlet store |
| onboarding | Application form with document uploads (FSSAI/PAN/GST/bank), status/resubmit views |
| earnings | Per-restaurant earnings summary |

Tablet-first: `supportsTablet`, landscape allowed, 1-minute heartbeat to the API (console shows
last-seen). Staff can answer WebRTC calls (`restaurant:<id>` topic rings every staff device; one
atomic answer wins).

## rider-app (Bocardo Rider, `app.bocardo.rider`)

Routes: `(auth)/`, `(onboarding)/`, `(tabs)/` duty·earnings·history·profile, `support/new`.
Guide: [`rider-app/README.md`](../rider-app/README.md).

| Feature | Notes |
|---|---|
| duty | Go online/offline, current offer countdown (`OfferModal`, 30 s, ringer), battery/autostart setup card required before online |
| trip | `TripPanel`: navigate (deep-link to Google Maps app) → arrived at restaurant → picked up (warning if food not ready) → arrived at drop → OTP deliver / undeliverable (≥10 min) + camera-only doorstep photo (`core/proof`) |
| location | `background-tracking.ts`: Android foreground service/iOS background location, **batch + offline queue with ordered replay**, adaptive profiles (30 s/50 m idle, 10 s/20 m on-trip; battery budget) |
| power | `core/power/battery-optimization.ts`: ignore-battery-optimizations request + OEM autostart deep links (Xiaomi/Vivo/Oppo/OnePlus/Huawei) |
| onboarding/profile | KYC form (Aadhaar/PAN/licence/RC/insurance/bank) with document pickers + strict ISO date validation (`DateField`), status/resubmit |
| earnings/history | Trip earnings and history lists |

Background task registration happens in `src/app/_layout.tsx` at app start; on restart the app
re-arms tracking while the server still says online (server auto-offlines after 15 min silence).

## Cross-app mechanisms

- **Auth flow:** Firebase Phone Auth (device attestation via App Check) → ID token exchanged at
  `POST /auth/firebase-phone` → Supabase session persisted in `session-store`. See
  [09 — Security](09-security-compliance.md#authentication-flows).
- **Push:** FCM token registered to `/me/devices` on sign-in/refresh; VoIP/data pushes use the
  `calls` channel so killed apps still ring with Answer/Decline.
- **Calling:** shared `core/calls` engine — caller starts via API policy check, SDP offer/answer via
  `/calls/:id/*`, ICE gathered fully before sending; `features/calls/CallLayer` renders the UI in
  all three apps. PSTN fallback surfaces `USE_IN_APP_CALLING` when provider is `none`.
- **Maps cost discipline:** native SDK maps on device (unbilled), phone-first reverse geocoding,
  Places session tokens via API for address search, no Directions calls for tracking (local guide
  line), rider navigation deep-links out to Google Maps. Rationale: [architecture.md § Maps](architecture.md#maps-google-cost-first),
  sizes: [apk-size-audit.md](apk-size-audit.md).
- **Remote config / force update:** `use-app-config` + `ForceUpdateGate` block below
  `app_config.min_app_version`.
- **Telemetry/consent:** first-launch consent sheet (`Allow` / `Essential only`, equal weight),
  changeable in Settings → Privacy; PostHog starts only after opt-in. Catalogue:
  [telemetry.md](telemetry.md#4-event-catalogue).

## Native config & build profiles

`app.config.ts` per app (bundle id / scheme above): Firebase file referenced only when present (a
missing file would break config eval for every platform), iOS privacy manifests (location/phone/
camera/photo-library data types per app), Android release-signing wrapper, `assertReleaseEnv()`
fails release builds without https `EXPO_PUBLIC_*` values. EAS profiles (`eas.json`):

| Profile | Android | Channel/env | Use |
|---|---|---|---|
| `development` | APK, dev client | development | Local/cloud dev builds |
| `preview` | APK (phone ABIs only, compressed libs) | preview | Tester installs, store-less distribution |
| `production` | AAB (`app-bundle`) | production | Play Store |

Release env values come from **EAS environment variables** (`eas env:list preview`), not `.env`.
Automated APK releases (signing verification, ABI/size gates, VPS/R2 publishing) are documented in
[12 — Release management](12-release-management.md#mobile-releases-android-apks); test builds via
[mobile-test-build workflow](11-devops-cicd-environments.md).
