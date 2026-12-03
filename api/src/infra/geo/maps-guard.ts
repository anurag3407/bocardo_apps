import { Logger } from '@nestjs/common';
import type { KvStore } from '../kv/kv-store';

/** Stops calling a failing upstream for a cooldown, so an outage costs no latency per request. */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly threshold = 5,
    private readonly cooldownMs = 30_000,
  ) {}

  get open(): boolean {
    return Date.now() < this.openUntil;
  }

  success(): void {
    this.failures = 0;
  }

  failure(): void {
    if (++this.failures >= this.threshold) {
      this.openUntil = Date.now() + this.cooldownMs;
      this.failures = 0;
    }
  }
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Hard daily caps on billable map events, shared by every API instance through Redis.
 * Each Google SKU gets its own bucket, so one feature running hot (say, autocomplete) cannot
 * starve another (place details). `limits` is one number for every bucket, or a per-bucket map.
 * The days reset at midnight IST, and the GCP per-API quotas sit above these as a backstop.
 */
export class MapsBudget {
  private readonly logger = new Logger(MapsBudget.name);

  constructor(
    private readonly kv: KvStore,
    private readonly limits: number | Readonly<Record<string, number>>,
  ) {}

  private limitFor(bucket: string): number {
    if (typeof this.limits === 'number') return this.limits;
    const limit = this.limits[bucket];
    if (limit === undefined) throw new Error(`no maps budget configured for "${bucket}"`);
    return limit;
  }

  private key(bucket: string) {
    const day = new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
    return `maps:budget:${bucket}:${day}`;
  }

  /** Fails open when Redis is down: losing the cap for a while beats losing maps. */
  async tryConsume(bucket: string, units = 1): Promise<boolean> {
    const limit = this.limitFor(bucket);
    try {
      const used = await this.kv.incr(this.key(bucket), 2 * 86_400, units);
      if (used <= limit) return true;
      if (used - units < limit)
        this.logger.error(`daily maps budget exhausted for ${bucket} (${limit})`);
      return false;
    } catch {
      return true;
    }
  }

  /** True once `bucket` has nothing left today (without spending anything). */
  async exhausted(bucket: string, headroom = 0): Promise<boolean> {
    const limit = this.limitFor(bucket);
    const used = await this.kv.get<number>(this.key(bucket)).catch(() => null);
    return Number(used ?? 0) + headroom >= limit;
  }
}
