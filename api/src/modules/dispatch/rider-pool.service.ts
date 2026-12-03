import { Inject, Injectable } from '@nestjs/common';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { trackingKeys, type LiveLocation, type StoredLocation } from '../tracking/tracking.keys';

const LOCATION_TTL_S = 10 * 60;

/** Live rider availability in Redis: who is online, where, and who is free. */
@Injectable()
export class RiderPool {
  constructor(@Inject(KV_STORE) private readonly kv: KvStore) {}

  async goOnline(riderId: string, cityId: string, location: LiveLocation, busy: boolean) {
    await this.updateLocation(riderId, cityId, location, !busy);
    if (busy) await this.markBusy(riderId, cityId);
    else await this.markIdle(riderId, cityId);
  }

  async goOffline(riderId: string, cityId: string) {
    await Promise.all([
      this.kv.geoRemove(trackingKeys.ridersGeo(cityId), riderId),
      this.kv.srem(trackingKeys.idleRiders(cityId), riderId),
    ]);
  }

  async markBusy(riderId: string, cityId: string) {
    await Promise.all([
      this.kv.srem(trackingKeys.idleRiders(cityId), riderId),
      // Busy riders stay out of the dispatch GEO index until they are idle.
      this.kv.geoRemove(trackingKeys.ridersGeo(cityId), riderId),
    ]);
  }

  async markIdle(riderId: string, cityId: string) {
    await Promise.all([
      this.kv.sadd(trackingKeys.idleRiders(cityId), riderId),
      this.kv.set(trackingKeys.riderIdleSince(riderId), Date.now(), { ttlSeconds: 12 * 60 * 60 }),
    ]);
    // Re-index the last known position; the next ping refreshes it.
    const location = await this.location(riderId).catch(() => null);
    if (location)
      await this.kv
        .geoAdd(trackingKeys.ridersGeo(cityId), riderId, location.lng, location.lat)
        .catch(() => undefined);
  }

  async updateLocation(
    riderId: string,
    cityId: string,
    location: StoredLocation,
    indexForDispatch = true,
  ) {
    await Promise.all([
      this.kv.set(trackingKeys.riderLocation(riderId), location, { ttlSeconds: LOCATION_TTL_S }),
      ...(indexForDispatch
        ? [this.kv.geoAdd(trackingKeys.ridersGeo(cityId), riderId, location.lng, location.lat)]
        : []),
    ]);
  }

  location(riderId: string) {
    return this.kv.get<StoredLocation>(trackingKeys.riderLocation(riderId));
  }

  /** Last positions for many riders in one Redis command, in input order. */
  locations(riderIds: string[]) {
    return this.kv.mget<StoredLocation>(riderIds.map(trackingKeys.riderLocation));
  }

  /** Position and idle time for many riders in one Redis command (dispatch scoring). */
  async snapshots(
    riderIds: string[],
  ): Promise<{ location: StoredLocation | null; idleSeconds: number }[]> {
    if (!riderIds.length) return [];
    const values = await this.kv.mget<StoredLocation | number>([
      ...riderIds.map(trackingKeys.riderLocation),
      ...riderIds.map(trackingKeys.riderIdleSince),
    ]);
    const now = Date.now();
    return riderIds.map((_, i) => {
      const since = Number(values[riderIds.length + i] ?? 0);
      const location = values[i];
      return {
        location: location && typeof location === 'object' ? location : null,
        idleSeconds: Number.isFinite(since) && since > 0 ? Math.max(0, (now - since) / 1000) : 0,
      };
    });
  }
}
