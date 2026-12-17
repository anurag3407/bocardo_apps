import { loadEnv } from '../../config/env';
import { AnalyticsService, stableUuid } from './analytics.service';

const captured: Record<string, unknown>[] = [];
jest.mock('posthog-node', () => ({
  PostHog: jest.fn().mockImplementation(() => ({
    capture: (e: Record<string, unknown>) => captured.push(e),
    identify: (e: Record<string, unknown>) => captured.push({ identify: e }),
    shutdown: jest.fn().mockResolvedValue(undefined),
  })),
}));

function dbReturning(consent: boolean | null, version = loadEnv({}).CONSENT_POLICY_VERSION) {
  const chain = {
    selectFrom: () => chain,
    select: () => chain,
    where: () => chain,
    executeTakeFirst: () =>
      Promise.resolve(consent === null ? undefined : { analytics_consent: consent, consent_policy_version: version, is_blocked: false, deleted_at: null }),
  };
  return chain as never;
}

describe('stableUuid', () => {
  it('is deterministic and RFC 4122 shaped', () => {
    const a = stableUuid('order:1:PLACED');
    expect(a).toBe(stableUuid('order:1:PLACED'));
    expect(a).not.toBe(stableUuid('order:1:DELIVERED'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('AnalyticsService', () => {
  beforeEach(() => (captured.length = 0));

  it('is a no-op without a PostHog key', async () => {
    const svc = new AnalyticsService(loadEnv({}), dbReturning(true));
    expect(svc.enabled).toBe(false);
    await svc.capture({ event: 'order_placed', userId: 'u1', subjectId: 'order:1' });
    expect(captured).toHaveLength(0);
  });

  it('links events to the person only with analytics consent', async () => {
    const svc = new AnalyticsService(loadEnv({ POSTHOG_API_KEY: 'phc_test' }), dbReturning(true));
    await svc.capture({
      event: 'order_placed',
      userId: 'u1',
      subjectId: 'order:1',
      dedupeKey: 'k',
    });
    expect(captured[0]).toMatchObject({
      distinctId: 'u1',
      event: 'order_placed',
      uuid: stableUuid('k'),
    });
    expect(
      (captured[0].properties as Record<string, unknown>).$process_person_profile,
    ).toBeUndefined();
  });

  it('sends personless events when consent is missing or declined', async () => {
    for (const consent of [false, null]) {
      captured.length = 0;
      const svc = new AnalyticsService(
        loadEnv({ POSTHOG_API_KEY: 'phc_test' }),
        dbReturning(consent),
      );
      await svc.capture({ event: 'order_placed', userId: 'u1', subjectId: 'order:1' });
      expect(captured[0]).toMatchObject({ distinctId: expect.stringMatching(/^anon:[a-f0-9]{64}$/) });
      expect((captured[0].properties as Record<string, unknown>).$process_person_profile).toBe(
        false,
      );
      await svc.identify('u1', { city: 'x' });
      expect(captured).toHaveLength(1);
    }
  });

  it('ignores prior policy opt-ins and strips identifiers, text and phone numbers', async () => {
    const svc = new AnalyticsService(loadEnv({ POSTHOG_API_KEY: 'phc_test' }), dbReturning(true, 'old'));
    await svc.capture({
      event: 'order_cancelled', userId: 'u1', subjectId: 'order:1',
      properties: { rider_id: 'rider', order_id: 'order', cancel_reason: 'free text', phone: 'private', item_count: 1 },
    });
    expect(captured[0]).toMatchObject({ distinctId: expect.stringMatching(/^anon:/), properties: { item_count: 1 } });
    const properties = captured[0].properties;
    for (const field of ['rider_id', 'order_id', 'cancel_reason', 'phone']) expect(properties).not.toHaveProperty(field);
    await svc.identify('u1', { city: 'test' });
    expect(captured).toHaveLength(1);
  });

  it('applies a fresh consent answer without waiting for the cache', async () => {
    const svc = new AnalyticsService(loadEnv({ POSTHOG_API_KEY: 'phc_test' }), dbReturning(true));
    svc.rememberConsent('u1', false);
    await svc.capture({ event: 'order_placed', userId: 'u1', subjectId: 'order:1' });
    expect(captured[0]).toMatchObject({ distinctId: expect.stringMatching(/^anon:[a-f0-9]{64}$/) });
  });
});
