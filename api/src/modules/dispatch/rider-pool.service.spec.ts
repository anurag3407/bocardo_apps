import { MemoryKvStore } from '../../infra/kv/memory-kv-store';
import { trackingKeys } from '../tracking/tracking.keys';
import { RiderPool } from './rider-pool.service';

const at = new Date().toISOString();
const loc = (lat: number) => ({ lat, lng: 77.6, heading: null, speedMps: null, at });

describe('RiderPool batch reads', () => {
  it('reads many locations in one MGET, in input order', async () => {
    const kv = new MemoryKvStore();
    const mget = jest.spyOn(kv, 'mget');
    const pool = new RiderPool(kv);
    await pool.updateLocation('a', 'blr', loc(12.1));
    await pool.updateLocation('c', 'blr', loc(12.3));

    expect((await pool.locations(['c', 'b', 'a'])).map((l) => l?.lat ?? null)).toEqual([
      12.3,
      null,
      12.1,
    ]);
    expect(mget).toHaveBeenCalledTimes(1);
  });

  it('returns position and idle time per rider from a single MGET', async () => {
    const kv = new MemoryKvStore();
    const mget = jest.spyOn(kv, 'mget');
    const pool = new RiderPool(kv);
    await pool.updateLocation('a', 'blr', loc(12.1));
    await kv.set(trackingKeys.riderIdleSince('a'), Date.now() - 90_000);
    await kv.set(trackingKeys.riderIdleSince('b'), 'garbage');

    const [a, b] = await pool.snapshots(['a', 'b']);
    expect(mget).toHaveBeenCalledTimes(1);
    expect(a.location?.lat).toBe(12.1);
    expect(a.idleSeconds).toBeGreaterThanOrEqual(89);
    expect(b).toEqual({ location: null, idleSeconds: 0 });
    expect(await pool.snapshots([])).toEqual([]);
  });
});
