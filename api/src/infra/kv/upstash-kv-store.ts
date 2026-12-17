import { Redis } from '@upstash/redis';
import type { GeoHit, KvStore } from './kv-store';

const MGET_CHUNK = 500;

export class UpstashKvStore implements KvStore {
  constructor(private readonly redis: Redis) {}

  get<T>(key: string): Promise<T | null> {
    return this.redis.get<T>(key);
  }

  async mget<T>(keys: string[]): Promise<(T | null)[]> {
    const out: (T | null)[] = [];
    // chunked so one huge read stays under Upstash's request/response size limits
    for (let i = 0; i < keys.length; i += MGET_CHUNK) {
      const chunk = keys.slice(i, i + MGET_CHUNK);
      out.push(...(await this.redis.mget<(T | null)[]>(...chunk)));
    }
    return out;
  }

  async set(
    key: string,
    value: unknown,
    opts: { ttlSeconds?: number; onlyIfAbsent?: boolean } = {},
  ) {
    const base = opts.ttlSeconds ? { ex: opts.ttlSeconds } : {};
    const res = opts.onlyIfAbsent
      ? await this.redis.set(key, value, { ...base, nx: true } as never)
      : await this.redis.set(key, value, base as never);
    return res === 'OK';
  }

  async finishLease(key: string, claim: object, result?: { value: object; ttlSeconds: number }) {
    // Upstash's default serializer stores plain objects as JSON. CAS the claim
    // including its nonce so a late handler can't overwrite a subsequent claim.
    const changed = await this.redis.eval(
      `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
       if ARGV[2] == '' then return redis.call('DEL', KEYS[1]) end
       redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
       return 1`,
      [key], [JSON.stringify(claim), result ? JSON.stringify(result.value) : '', result?.ttlSeconds ?? 0],
    );
    return changed === 1;
  }

  async del(...keys: string[]) {
    if (keys.length) await this.redis.del(...keys);
  }

  getdel<T>(key: string): Promise<T | null> {
    return this.redis.getdel<T>(key);
  }

  async incr(key: string, ttlSeconds?: number, by = 1) {
    if (!ttlSeconds) return by === 1 ? this.redis.incr(key) : this.redis.incrby(key, by);
    const [count] = await this.redis
      .multi()
      .incrby(key, by)
      .expire(key, ttlSeconds, 'NX')
      .exec<[number, number]>();
    return count;
  }

  async sadd(key: string, ...members: string[]) {
    if (members.length) await this.redis.sadd(key, members[0], ...members.slice(1));
  }

  async srem(key: string, ...members: string[]) {
    if (members.length) await this.redis.srem(key, ...members);
  }

  smembers(key: string) {
    return this.redis.smembers(key);
  }

  async sismember(key: string, member: string) {
    return (await this.redis.sismember(key, member)) === 1;
  }

  async geoAdd(key: string, member: string, lng: number, lat: number) {
    await this.redis.geoadd(key, { longitude: lng, latitude: lat, member });
  }

  async geoRemove(key: string, member: string) {
    await this.redis.zrem(key, member);
  }

  async geoSearch(
    key: string,
    lng: number,
    lat: number,
    radiusM: number,
    limit: number,
  ): Promise<GeoHit[]> {
    const hits = await this.redis.geosearch<string>(
      key,
      { type: 'FROMLONLAT', coordinate: { lon: lng, lat } },
      { type: 'BYRADIUS', radius: radiusM, radiusType: 'M' },
      'ASC',
      { count: { limit }, withDist: true },
    );
    return hits.map((h) => ({ member: String(h.member), distanceM: Number(h.dist) }));
  }
}
