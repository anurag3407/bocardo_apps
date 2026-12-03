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
    if (now >= this.nextSweep || this.counts.size >= this.maxKeys) this.sweep(now);
    const entry = this.counts.get(key);
    if (entry && entry.expiresAt > now) return ++entry.count;
    this.counts.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
    return 1;
  }

  get size() {
    return this.counts.size;
  }

  private sweep(now: number) {
    for (const [key, entry] of this.counts) if (entry.expiresAt <= now) this.counts.delete(key);
    this.nextSweep = now + 60_000;
  }
}

const localCounter = new LocalWindowCounter();

const RATE_LIMIT = 'rateLimit';

/** Fixed-window limiter keyed by user (or IP when anonymous) + route. Fails open if the store is down. */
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
    const key = `rl:${request.routeOptions.url}:${who}:${window}`;
    try {
      const count =
        opts.store === 'local'
          ? localCounter.incr(key, opts.windowSeconds)
          : await this.kv.incr(key, opts.windowSeconds);
      if (count > opts.limit) throw AppError.tooManyRequests();
    } catch (err) {
      if (err instanceof AppError) throw err;
      // limiter outage must not take the API down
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
