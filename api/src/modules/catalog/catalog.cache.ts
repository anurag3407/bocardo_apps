import { Inject, Injectable, Logger } from '@nestjs/common';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';

/**
 * Read-through cache helper. Cache failures degrade to a direct load —
 * a Redis outage slows the catalogue down but never takes it offline.
 */
@Injectable()
export class CatalogCache {
  private readonly logger = new Logger(CatalogCache.name);
  /**
   * Tiny per-instance L1 in front of Redis. Upstash bills per command, and the home screen reads
   * the same few keys for every user in a neighbourhood, so a short local hold removes most of
   * them. Kept short (≤20 s) so edits still show up quickly on every instance.
   */
  private readonly l1 = new Map<string, { value: unknown; expires: number }>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(@Inject(KV_STORE) private readonly kv: KvStore) {}

  async getOrLoad<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const local = this.l1.get(key);
    if (local && local.expires > Date.now()) return local.value as T;
    // concurrent misses for one key share a single Redis read / DB load
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;
    const work = this.readThrough(key, ttlSeconds, load).finally(() => this.inflight.delete(key));
    this.inflight.set(key, work);
    return work;
  }

  private async readThrough<T>(key: string, ttlSeconds: number, load: () => Promise<T>) {
    let value: T | null = null;
    try {
      value = await this.kv.get<T>(key);
    } catch (err) {
      this.logger.warn(`cache read failed for ${key}: ${(err as Error).message}`);
    }
    if (value === null) {
      value = await load();
      this.kv.set(key, value, { ttlSeconds }).catch(() => undefined);
    }
    this.remember(key, value, Math.min(ttlSeconds, L1_MAX_TTL_S));
    return value;
  }

  private remember(key: string, value: unknown, ttlSeconds: number) {
    if (this.l1.size >= L1_MAX_ENTRIES) {
      // drop the oldest insertion (Map preserves insertion order)
      const oldest = this.l1.keys().next().value;
      if (oldest !== undefined) this.l1.delete(oldest);
    }
    this.l1.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  }

  async invalidateMenu(restaurantId: string) {
    this.l1.delete(menuKey(restaurantId));
    await this.kv.del(menuKey(restaurantId)).catch(() => undefined);
  }
}

const L1_MAX_TTL_S = 20;
const L1_MAX_ENTRIES = 2000;

export const menuKey = (restaurantId: string) => `menu:${restaurantId}`;
// v2: rows carry veg_item_count; a new key keeps old-shape entries from being read after deploy
export const nearbyKey = (geohash: string) => `nearby:v2:${geohash}`;
