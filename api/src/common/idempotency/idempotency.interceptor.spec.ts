import { firstValueFrom, of, throwError } from 'rxjs';
import { MemoryKvStore } from '../../infra/kv/memory-kv-store';
import { AppError } from '../errors/app-error';
import { IdempotencyInterceptor } from './idempotency.interceptor';

const ctx = (body = { amount: 123 }) => ({
  switchToHttp: () => ({ getRequest: () => ({
    method: 'POST', url: '/order', user: { id: 'user' }, body, headers: { 'idempotency-key': 'fixture-1' },
  }) }),
}) as never;
describe('request replay', () => {
  const next = () => ({ handle: jest.fn().mockReturnValue(of({ id: 'created' })) });

  it('replays the first result and rejects a changed payload', async () => {
    const guard = new IdempotencyInterceptor(new MemoryKvStore());
    const handler = next();
    const response = await firstValueFrom(await guard.intercept(ctx(), handler));
    expect(await firstValueFrom(await guard.intercept(ctx(), handler))).toEqual(response);
    await expect(guard.intercept(ctx({amount: 456}), handler)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });

  it('does not issue a mutation when the claim is unavailable or ambiguous', async () => {
    const kv = new MemoryKvStore();
    const guard = new IdempotencyInterceptor(kv);
    const handler = next();
    jest.spyOn(kv, 'set').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false);
    await expect(guard.intercept(ctx(), handler)).rejects.toMatchObject({ code: 'IDEMPOTENCY_UNAVAILABLE' });
    await expect(guard.intercept(ctx(), handler)).rejects.toMatchObject({ code: 'IDEMPOTENCY_UNAVAILABLE' });
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('a late completion cannot overwrite a new claim', async () => {
    const kv = new MemoryKvStore();
    await kv.set('key', { nonce: 'new' });
    expect(await kv.finishLease('key', { nonce: 'old' })).toBe(false);
    expect(await kv.get('key')).toEqual({ nonce: 'new' });
  });

  it('releases a validation error but retains a lease after an ambiguous failure', async () => {
    const guard = new IdempotencyInterceptor(new MemoryKvStore());
    const handler = next();
    handler.handle.mockReturnValueOnce(throwError(() => AppError.badRequest('INVALID', 'Review request')));
    await expect(firstValueFrom(await guard.intercept(ctx(), handler))).rejects.toMatchObject({ code: 'INVALID' });
    handler.handle.mockReturnValueOnce(throwError(() => new Error('network')));
    await expect(firstValueFrom(await guard.intercept(ctx(), handler))).rejects.toThrow('network');
    await expect(guard.intercept(ctx(), handler)).rejects.toMatchObject({ code: 'REQUEST_IN_PROGRESS' });
  });
});
