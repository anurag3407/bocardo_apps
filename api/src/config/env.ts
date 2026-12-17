import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v : undefined));

/**
 * Strict boolean. `z.coerce.boolean()` is unsafe for env vars because
 * `Boolean("false") === true`; an operator trying to disable a flag would
 * silently enable it.
 */
export const envBoolean = z
  .union([z.boolean(), z.string()])
  .transform((value, ctx) => {
    if (typeof value === 'boolean') return value;
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
    ctx.addIssue({
      code: 'custom',
      message: 'must be one of true/false/1/0/yes/no/on/off',
    });
    return z.NEVER;
  });

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** Allow in-memory / direct / log fallback providers even when NODE_ENV=production (useful for staging / Render test deploys). */
    ALLOW_DEV_FALLBACKS: envBoolean.default(false),
    PORT: z.coerce.number().int().default(4000),
    API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    /**
     * Serve Swagger UI at /docs and the spec at /docs-json. Off by default in production: the
     * apps build their clients from openapi.json in the repo, and a public map of every endpoint
     * only helps attackers.
     */
    API_DOCS_PUBLIC: envBoolean.optional(),
    /**
     * Reverse-proxy hops in front of the API whose X-Forwarded-For we trust. 1 = Caddy, which
     * replaces any client-sent X-Forwarded-For. Raise it only if another proxy (e.g. a load
     * balancer) is added in front of Caddy; request.ip feeds the rate limits and OTP abuse checks.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    /** Server secret for derived values (delivery OTPs). Rotate with care: in-flight OTPs change. */
    APP_SECRET: z.string().min(16).default('dev-only-insecure-app-secret'),
    /**
     * Secret for the internal release-publishing endpoint. Must be different from
     * APP_SECRET: the deploy pipeline is lower-trust than the delivery-OTP key.
     * Falls back to APP_SECRET with a warning until operators rotate.
     */
    DEPLOY_SECRET: optionalString,
    /**
     * Telemetry. Everything here is optional: without a key the matching integration is a no-op.
     * SENTRY_DSN: API error + performance reporting. POSTHOG_API_KEY (project key, phc_…): server-side
     * business events (order lifecycle, payments). The admin console reads PostHog and Sentry back
     * through POSTHOG_PERSONAL_API_KEY (+ POSTHOG_PROJECT_ID) and SENTRY_AUTH_TOKEN (+ SENTRY_ORG).
     */
    SENTRY_DSN: optionalString,
    SENTRY_ENVIRONMENT: optionalString,
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
    /** Read-only org token (scopes: org:read, project:read, event:read) for the console's App health page. */
    SENTRY_AUTH_TOKEN: optionalString,
    SENTRY_ORG: optionalString,
    /** https://sentry.io, or https://de.sentry.io for EU-region orgs. */
    SENTRY_API_URL: z.string().url().default('https://sentry.io'),
    POSTHOG_API_KEY: optionalString,
    /** Ingestion host: https://us.i.posthog.com or https://eu.i.posthog.com. */
    POSTHOG_HOST: z.string().url().default('https://us.i.posthog.com'),
    /** Personal API key with query:read, for the console's Product analytics page. */
    POSTHOG_PERSONAL_API_KEY: optionalString,
    POSTHOG_PROJECT_ID: optionalString,
    /** Bump when the privacy notice changes materially: apps re-ask for consent. */
    CONSENT_POLICY_VERSION: z.string().default('2026-12-04'),
    /** Permit the mock payment provider in production (staging only). */
    ALLOW_MOCK_PAYMENTS: envBoolean.default(false),

    DATABASE_URL: z.string().default('postgresql://postgres:postgres@127.0.0.1:54322/postgres'),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

    SUPABASE_URL: z.string().url().default('http://127.0.0.1:54321'),
    SUPABASE_SERVICE_ROLE_KEY: optionalString,
    SUPABASE_JWT_SECRET: optionalString,

    UPSTASH_REDIS_REST_URL: optionalString,
    UPSTASH_REDIS_REST_TOKEN: optionalString,

    QSTASH_TOKEN: optionalString,
    QSTASH_CURRENT_SIGNING_KEY: optionalString,
    QSTASH_NEXT_SIGNING_KEY: optionalString,

    FIREBASE_SERVICE_ACCOUNT_PATH: optionalString,
    FIREBASE_SERVICE_ACCOUNT_BASE64: optionalString,

    GEO_PROVIDER: z.enum(['mapbox', 'google']).default('google'),
    /** Google Routes SKU: essentials (cheapest, default) | pro (live traffic) | enterprise (2-wheeler + traffic). */
    MAPS_ROUTING_TIER: z.enum(['essentials', 'pro', 'enterprise']).default('essentials'),
    MAPBOX_ACCESS_TOKEN: optionalString,
    GOOGLE_MAPS_API_KEY: optionalString,
    /**
     * Hard daily caps (IST days) on billable Google calls, one per SKU. Beyond a cap the API
     * degrades instead of paying: routes and ETAs to straight-line estimates, autocomplete and
     * reverse geocoding to Mapbox (100k free a month). Google's free tier is ~10,000 calls a
     * month per Essentials SKU (about 330 a day). The defaults sit a little above that, which
     * bounds the worst month at roughly $450 in total. Raise them from real usage, not up front.
     */
    // Compute Routes (delivery quotes; cached 12 h per address-cell pair)
    MAPS_DAILY_ROUTES: z.coerce.number().int().positive().default(1_000),
    // Route Matrix elements (dispatch: ≤5 finalist riders per round; cached 3 min)
    MAPS_DAILY_MATRIX_ELEMENTS: z.coerce.number().int().positive().default(1_500),
    // Places Autocomplete requests: free inside a session that ends in place details, so this
    // only bounds abandoned searches
    MAPS_DAILY_AUTOCOMPLETE: z.coerce.number().int().positive().default(2_000),
    // Place Details (Essentials fields): what a completed address search actually costs
    MAPS_DAILY_PLACE_DETAILS: z.coerce.number().int().positive().default(500),
    // Geocoding (reverse; the phone's own geocoder is tried first, then a 24 h cell cache)
    MAPS_DAILY_GEOCODES: z.coerce.number().int().positive().default(300),
    /** Day cap for Mapbox matrix/route calls; beyond it the API degrades to estimates. */
    MAPS_DAILY_MAPBOX_ELEMENTS: z.coerce.number().int().positive().default(50_000),

    /**
     * Phone-network (PSTN) bridge, only used by old app versions and as an opt-in fallback.
     * In-app VoIP calling needs no provider; `none` disables the PSTN bridge entirely.
     */
    TELEPHONY_PROVIDER: z.enum(['none', 'exotel', 'twilio', 'direct']).default('none'),
    /**
     * In-app calling (WebRTC). Media goes peer-to-peer, or through our own coturn relay when
     * NAT blocks that. TURN_URLS: comma-separated, e.g.
     * "turn:turn.bocardo.app:3478?transport=udp,turn:turn.bocardo.app:3478?transport=tcp,turns:turn.bocardo.app:5349".
     * TURN_SECRET must equal coturn's static-auth-secret (time-limited REST credentials).
     */
    TURN_URLS: optionalString,
    TURN_SECRET: optionalString,
    /** Defaults to the TURN host's STUN port, else a public STUN server in development. */
    STUN_URLS: optionalString,
    TURN_CREDENTIAL_TTL_S: z.coerce.number().int().min(300).max(86_400).default(3600),
    EXOTEL_SID: optionalString,
    EXOTEL_API_KEY: optionalString,
    EXOTEL_API_TOKEN: optionalString,
    EXOTEL_SUBDOMAIN: z.string().default('api.exotel.com'),
    EXOTEL_CALLER_ID: optionalString,
    TWILIO_ACCOUNT_SID: optionalString,
    TWILIO_AUTH_TOKEN: optionalString,
    TWILIO_CALLER_ID: optionalString,
    TWILIO_MESSAGE_SERVICE_SID: optionalString,
    TWILIO_FROM_NUMBER: optionalString,
    /** Shared secret appended to telephony status-callback URLs. */
    TELEPHONY_WEBHOOK_TOKEN: optionalString,

    SMS_PROVIDER: z.enum(['msg91', 'twilio', 'log']).default('log'),
    /** Optional webhook (e.g. ntfy.sh / Discord) for receiving test OTPs when SMS_PROVIDER=log. */
    DEV_OTP_WEBHOOK_URL: optionalString,
    MSG91_AUTH_KEY: optionalString,
    MSG91_OTP_TEMPLATE_ID: optionalString,
    /** TRAI DLT registration (India): principal entity + approved OTP content template + 6-char header. */
    DLT_PRINCIPAL_ENTITY_ID: optionalString,
    DLT_OTP_TEMPLATE_ID: optionalString,
    SMS_SENDER_ID: z.string().default('BOCRDO'),
    /** Supabase Auth "Send SMS" hook secret (v1,whsec_…). */
    SUPABASE_SEND_SMS_HOOK_SECRET: optionalString,

    TURNSTILE_SECRET_KEY: optionalString,
    /** Require Firebase App Check / Turnstile before an OTP can be requested. */
    OTP_HUMAN_CHECK: z.enum(['required', 'optional']).default('optional'),

    RAZORPAY_KEY_ID: optionalString,
    RAZORPAY_KEY_SECRET: optionalString,
    RAZORPAY_WEBHOOK_SECRET: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.DEV_OTP_WEBHOOK_URL) {
      try {
        new URL(env.DEV_OTP_WEBHOOK_URL);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['DEV_OTP_WEBHOOK_URL'],
          message: 'must be a valid URL',
        });
      }
    }
    if (env.NODE_ENV !== 'production' || env.ALLOW_DEV_FALLBACKS) return;
    if (!env.FIREBASE_SERVICE_ACCOUNT_PATH && !env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
      ctx.addIssue({
        code: 'custom', path: ['FIREBASE_SERVICE_ACCOUNT_PATH'],
        message: 'set this or FIREBASE_SERVICE_ACCOUNT_BASE64 for phone sign-in and App Check',
      });
    }
    if (!env.SUPABASE_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['SUPABASE_URL'], message: 'must use HTTPS in production' });
    }
    // In-memory/dev fallbacks are unsafe with more than one instance — require real providers.
    if (env.TELEPHONY_PROVIDER === 'direct') {
      ctx.addIssue({
        code: 'custom',
        path: ['TELEPHONY_PROVIDER'],
        message: 'direct dialing exposes phone numbers; use none (in-app calling), exotel or twilio',
      });
    }
    if (!env.TURN_URLS || !env.TURN_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURN_URLS'],
        message:
          'TURN_URLS and TURN_SECRET are required in production: without a relay, in-app calls fail behind carrier NAT',
      });
    }
    if (
      (env.TELEPHONY_PROVIDER === 'exotel' || env.TELEPHONY_PROVIDER === 'twilio') &&
      !env.TELEPHONY_WEBHOOK_TOKEN
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['TELEPHONY_WEBHOOK_TOKEN'],
        message: 'required when a PSTN telephony provider is configured',
      });
    }
    if (env.SMS_PROVIDER === 'log') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'log does not send SMS; use msg91 or twilio',
      });
    }
    if (env.DEV_OTP_WEBHOOK_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_OTP_WEBHOOK_URL'],
        message: 'must not be set in production',
      });
    }
    if (env.SMS_PROVIDER === 'msg91' && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_AUTH_KEY'],
        message: 'MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required when SMS_PROVIDER=msg91',
      });
    }
    if (
      env.SMS_PROVIDER === 'twilio' &&
      (!env.TWILIO_ACCOUNT_SID ||
        !env.TWILIO_AUTH_TOKEN ||
        (!env.TWILIO_MESSAGE_SERVICE_SID && !env.TWILIO_FROM_NUMBER))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['TWILIO_ACCOUNT_SID'],
        message:
          'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_MESSAGE_SERVICE_SID or TWILIO_FROM_NUMBER are required when SMS_PROVIDER=twilio',
      });
    }
    if (env.OTP_HUMAN_CHECK !== 'required') {
      ctx.addIssue({
        code: 'custom',
        path: ['OTP_HUMAN_CHECK'],
        message: 'must be "required" in production (SMS pumping protection)',
      });
    }
    if (env.APP_SECRET === 'dev-only-insecure-app-secret') {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_SECRET'],
        message: 'set a real secret in production',
      });
    }
    if (env.ALLOW_MOCK_PAYMENTS) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_MOCK_PAYMENTS'],
        message: 'must not be enabled in strict production',
      });
    }
    if (!env.DEPLOY_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEPLOY_SECRET'],
        message: 'required in strict production (must differ from APP_SECRET)',
      });
    } else if (env.DEPLOY_SECRET === env.APP_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEPLOY_SECRET'],
        message: 'must differ from APP_SECRET',
      });
    }
    const required: (keyof typeof env)[] = [
      'SUPABASE_SERVICE_ROLE_KEY',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'QSTASH_TOKEN',
      'QSTASH_CURRENT_SIGNING_KEY',
      'QSTASH_NEXT_SIGNING_KEY',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'SUPABASE_SEND_SMS_HOOK_SECRET',
    ];
    for (const key of required) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: 'required in production' });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
