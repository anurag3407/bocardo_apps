import { LocalWindowCounter, RateLimitGuard } from './rate-limit.guard';

describe('LocalWindowCounter', () => {
  it('counts within a window and restarts after it', () => {
    const c = new LocalWindowCounter();
    const t0 = 1_000_000;
    expect(c.incr('k', 60, t0)).toBe(1);
    expect(c.incr('k', 60, t0 + 1_000)).toBe(2);
    expect(c.incr('other', 60, t0 + 1_000)).toBe(1);
    expect(c.incr('k', 60, t0 + 61_000)).toBe(1);
  });

  it('sweeps expired windows so memory stays bounded', () => {
    const c = new LocalWindowCounter();
    const t0 = 1_000_000;
    for (let i = 0; i < 100; i++) c.incr(`rider-${i}`, 60, t0);
    expect(c.size).toBe(100);
    c.incr('late', 60, t0 + 120_000);
    expect(c.size).toBe(1);
  });

  it('sweeps early when it reaches its key cap', () => {
    const c = new LocalWindowCounter(10);
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) c.incr(`k${i}`, 1, t0);
    c.incr('next', 1, t0 + 2_000);
    expect(c.size).toBe(1);
  });
});

describe('limiter availability', () => {
  it('caps active entries and still counts known windows', () => {
    const counter = new LocalWindowCounter(1);
    expect(counter.incr('known', 60, 0)).toBe(1);
    expect(counter.incr('new', 60, 1)).toBe(Infinity);
    expect(counter.size).toBe(1);
    expect(counter.incr('known', 60, 2)).toBe(2);
    expect(counter.incr('new', 60, 60_001)).toBe(1);
  });

  it('retains a local budget during a shared store outage', async () => {
    const guard = new RateLimitGuard(
      { get: () => ({ windowSeconds: 3600, limit: 1 }) } as never,
      { incr: jest.fn().mockRejectedValue(new Error('offline')) } as never,
    );
    const ctx = {
      getHandler: () => null,
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST', ip: 'local', routeOptions: { url: '/requests' } }) }),
    } as never;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
