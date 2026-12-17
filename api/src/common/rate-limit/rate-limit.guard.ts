import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  applyDecorators,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/request-context';

interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
  /**
   * 'shared' (default) counts in Redis across every API instance. 'local' counts in this
   * process only: no Redis command per request, at the price of the limit applying per
   * instance (N replicas allow up to N× the limit). Use it for high-frequency authenticated
   * routes where the limit is a backstop against runaway clients, not a security boundary.
   */
  store?: 'shared' | 'local';
}

/** Fixed-window counters for `store: 'local'`, swept as windows expire. */
export class LocalWindowCounter {
  private readonly counts = new Map<string, { count: number; expiresAt: number }>();
  private nextSweep = 0;

  constructor(private readonly maxKeys = 50_000) {}

  incr(key: string, windowSeconds: number, now = Date.now()): number {
    if (now >= this.nextSweep) this.sweep(now);
    const entry = this.counts.get(key);
    if (entry && entry.expiresAt > now) return ++entry.count;
    // When saturated, refuse new keys rather than rescanning or growing the
    // entire map on every request. Keep existing windows and their counts.
    if (!entry && this.counts.size >= this.maxKeys) return Number.POSITIVE_INFINITY;
    const expiresAt = now + windowSeconds * 1000;
    this.nextSweep = Math.min(this.nextSweep, expiresAt);
    this.counts.set(key, { count: 1, expiresAt });
    return 1;
  }

  get size() {
    return this.counts.size;
  }

  private sweep(now: number) {
    this.nextSweep = now + 60_000;
    for (const [key, entry] of this.counts) {
      if (entry.expiresAt <= now) this.counts.delete(key);
      else this.nextSweep = Math.min(this.nextSweep, Math.max(now + 1_000, entry.expiresAt));
    }
  }
}

const localCounter = new LocalWindowCounter();

const RATE_LIMIT = 'rateLimit';

/** Fixed-window limiter keyed by user (or IP when anonymous) + route. Falls back to an instance budget during a Redis outage. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(KV_STORE) private readonly kv: KvStore,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.get<RateLimitOptions>(RATE_LIMIT, ctx.getHandler());
    if (!opts) return true;
    const request = ctx.switchToHttp().getRequest<AppRequest>();
    const who = request.user?.id ?? request.ip;
    const window = Math.floor(Date.now() / 1000 / opts.windowSeconds);
    const key = `rl:${request.method}:${request.routeOptions.url}:${who}:${window}`;
    try {
      const count =
        opts.store === 'local'
          ? localCounter.incr(key, opts.windowSeconds)
          : await this.kv.incr(key, opts.windowSeconds);
      if (count > opts.limit) throw AppError.tooManyRequests();
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (localCounter.incr(key, opts.windowSeconds) > opts.limit) throw AppError.tooManyRequests();
    }
    return true;
  }
}

export const RateLimit = (
  limit: number,
  windowSeconds: number,
  opts: Pick<RateLimitOptions, 'store'> = {},
) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT, { limit, windowSeconds, ...opts }),
    UseGuards(RateLimitGuard),
  );
