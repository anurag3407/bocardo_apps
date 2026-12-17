export interface GeoHit {
  member: string;
  distanceM: number;
}

/**
 * The subset of Redis Bocardo relies on. Production uses Upstash; tests and
 * credential-less local dev use the in-memory implementation.
 */
export interface KvStore {
  get<T>(key: string): Promise<T | null>;
  /** Values for many keys, in order (null where missing). One command: Upstash bills per command. */
  mget<T>(keys: string[]): Promise<(T | null)[]>;
  /** Returns false when `onlyIfAbsent` is set and the key already exists. */
  set(
    key: string,
    value: unknown,
    opts?: { ttlSeconds?: number; onlyIfAbsent?: boolean },
  ): Promise<boolean>;
  /** Finish or release a lease only if the original claim is still current. */
  finishLease(key: string, claim: object, result?: { value: object; ttlSeconds: number }): Promise<boolean>;
  del(...keys: string[]): Promise<void>;
  /** Atomic GETDEL: returns the value and removes the key in one operation. */
  getdel<T>(key: string): Promise<T | null>;
  /**
   * Increments by `by` (default 1) and, on the first increment, sets the TTL (fixed-window
   * counters). One command whatever `by` is: Upstash bills per command.
   */
  incr(key: string, ttlSeconds?: number, by?: number): Promise<number>;

  sadd(key: string, ...members: string[]): Promise<void>;
  srem(key: string, ...members: string[]): Promise<void>;
  smembers(key: string): Promise<string[]>;
  sismember(key: string, member: string): Promise<boolean>;

  geoAdd(key: string, member: string, lng: number, lat: number): Promise<void>;
  geoRemove(key: string, member: string): Promise<void>;
  /** Nearest-first members within radius. */
  geoSearch(
    key: string,
    lng: number,
    lat: number,
    radiusM: number,
    limit: number,
  ): Promise<GeoHit[]>;
}

export const KV_STORE = Symbol('KV_STORE');
