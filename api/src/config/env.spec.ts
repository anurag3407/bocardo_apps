import { loadEnv } from './env';

const prodBase = {
  NODE_ENV: 'production',
  APP_SECRET: '0123456789abcdef0123456789abcdef',
  DEPLOY_SECRET: 'deploy-secret-0123456789abcdef',
  DATABASE_URL: 'postgresql://postgres:pass@db.example.com:6543/postgres',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
  UPSTASH_REDIS_REST_URL: 'https://redis.upstash.io',
  UPSTASH_REDIS_REST_TOKEN: 'redis-token',
  QSTASH_TOKEN: 'qstash-token',
  QSTASH_CURRENT_SIGNING_KEY: 'sig-1',
  QSTASH_NEXT_SIGNING_KEY: 'sig-2',
  RAZORPAY_KEY_ID: 'rzp_live_123',
  RAZORPAY_KEY_SECRET: 'rzp-secret',
  RAZORPAY_WEBHOOK_SECRET: 'rzp-webhook',
  TELEPHONY_PROVIDER: 'none',
  TURN_URLS: 'turn:turn.example.com:3478?transport=udp',
  TURN_SECRET: 'turn-secret',
  OTP_HUMAN_CHECK: 'required',
  FIREBASE_SERVICE_ACCOUNT_PATH: '/run/secrets/firebase.json',
  SUPABASE_SEND_SMS_HOOK_SECRET: 'v1,whsec_test',
  SMS_PROVIDER: 'msg91',
  MSG91_AUTH_KEY: 'msg91-key',
  MSG91_OTP_TEMPLATE_ID: 'tpl-123',
};

describe('loadEnv', () => {
  it('allows dev defaults in development', () => {
    const env = loadEnv({ NODE_ENV: 'development' });
    expect(env.SMS_PROVIDER).toBe('log');
    expect(env.TELEPHONY_PROVIDER).toBe('none');
  });

  it('accepts in-app calling without any telephony provider in strict production', () => {
    expect(loadEnv(prodBase).TELEPHONY_PROVIDER).toBe('none');
  });

  it('requires configured Firebase and a TLS Supabase origin in strict production', () => {
    expect(() => loadEnv({ ...prodBase, FIREBASE_SERVICE_ACCOUNT_PATH: '' })).toThrow(/FIREBASE_SERVICE_ACCOUNT/);
    expect(() => loadEnv({ ...prodBase, SUPABASE_URL: 'http://example.invalid' })).toThrow(/SUPABASE_URL/);
  });

  it('requires a TURN relay in strict production', () => {
    expect(() => loadEnv({ ...prodBase, TURN_URLS: '' })).toThrow(/TURN_URLS/);
  });

  it('requires a webhook token when a PSTN provider is configured', () => {
    expect(() => loadEnv({ ...prodBase, TELEPHONY_PROVIDER: 'exotel' })).toThrow(
      /TELEPHONY_WEBHOOK_TOKEN/,
    );
  });

  it('rejects SMS_PROVIDER=log in strict production', () => {
    expect(() => loadEnv({ ...prodBase, SMS_PROVIDER: 'log' })).toThrow(/SMS_PROVIDER/);
  });

  it('treats ALLOW_DEV_FALLBACKS="false" as false', () => {
    expect(() =>
      loadEnv({ ...prodBase, ALLOW_DEV_FALLBACKS: 'false', SMS_PROVIDER: 'log' }),
    ).toThrow(/SMS_PROVIDER/);
  });

  it('treats ALLOW_DEV_FALLBACKS="true" as true', () => {
    const env = loadEnv({
      NODE_ENV: 'production',
      ALLOW_DEV_FALLBACKS: 'true',
      APP_SECRET: '0123456789abcdef0123456789abcdef',
    });
    expect(env.ALLOW_DEV_FALLBACKS).toBe(true);
  });

  it('requires a deploy secret distinct from APP_SECRET in strict production', () => {
    expect(() => loadEnv({ ...prodBase, DEPLOY_SECRET: prodBase.APP_SECRET })).toThrow(
      /DEPLOY_SECRET/,
    );
  });

  it('rejects DEV_OTP_WEBHOOK_URL in strict production', () => {
    expect(() =>
      loadEnv({ ...prodBase, DEV_OTP_WEBHOOK_URL: 'https://ntfy.sh/bocardo-test' }),
    ).toThrow(/DEV_OTP_WEBHOOK_URL/);
  });

  it('accepts twilio SMS credentials in strict production', () => {
    const env = loadEnv({
      ...prodBase,
      SMS_PROVIDER: 'twilio',
      MSG91_AUTH_KEY: undefined,
      MSG91_OTP_TEMPLATE_ID: undefined,
      TWILIO_ACCOUNT_SID: 'AC123',
      TWILIO_AUTH_TOKEN: 'auth',
      TWILIO_MESSAGE_SERVICE_SID: 'MG123',
    });
    expect(env.SMS_PROVIDER).toBe('twilio');
  });
});
