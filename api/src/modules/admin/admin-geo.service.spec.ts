import { AppError } from '../../common/errors/app-error';

jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import { AdminGeoService } from './admin-geo.service';

interface MockCounts {
  city?: { id: string; name: string; timezone: string; is_active: boolean } | null;
  zone?: { id: string; city_id: string; name: string; is_active: boolean } | null;
  hasRestaurant?: boolean;
  hasRider?: boolean;
  hasOrder?: boolean;
}

function makeDb(opts: MockCounts) {
  const deletedTables: string[] = [];
  const makeQuery = (table: string) => {
    const chain = {
      selectAll: () => chain,
      select: () => chain,
      where: () => chain,
      limit: () => chain,
      orderBy: () => chain,
      returningAll: () => chain,
      set: () => chain,
      execute: async () => [],
      executeTakeFirstOrThrow: async () => opts.city,
      executeTakeFirst: async () => {
        if (table === 'cities') return opts.city ?? undefined;
        if (table === 'zones') return opts.zone ?? undefined;
        if (table === 'restaurants') return opts.hasRestaurant ? { id: 'r1' } : undefined;
        if (table === 'riders') return opts.hasRider ? { id: 'ri1' } : undefined;
        if (table === 'orders') return opts.hasOrder ? { id: 'o1' } : undefined;
        return undefined;
      },
    };
    return chain;
  };
  const tx = {
    selectFrom: (table: string) => makeQuery(table),
    deleteFrom: (table: string) => ({
      where: () => ({
        execute: async () => {
          deletedTables.push(table);
          return [];
        },
      }),
    }),
  };
  const db = {
    selectFrom: (table: string) => makeQuery(table),
    updateTable: (table: string) => makeQuery(table),
    transaction: () => ({
      execute: async <T>(fn: (executor: typeof tx) => Promise<T>) => fn(tx),
    }),
  };
  return { db, deletedTables };
}

describe('AdminGeoService', () => {
  const audit = { record: jest.fn(async () => undefined) };

  beforeEach(() => {
    audit.record.mockClear();
  });

  it('deletes an unused city and its zones', async () => {
    const { db, deletedTables } = makeDb({
      city: { id: 'c1', name: 'Bengaluru', timezone: 'Asia/Kolkata', is_active: true },
    });
    const svc = new AdminGeoService(db as never, audit as never);
    await svc.deleteCity('c1', 'admin-1');
    expect(deletedTables).toEqual(['zones', 'cities']);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'city.delete', entityId: 'c1' }),
    );
  });

  it('rejects deleting a city that has restaurants, riders, or orders', async () => {
    for (const flag of ['hasRestaurant', 'hasRider', 'hasOrder'] as const) {
      const { db, deletedTables } = makeDb({
        city: { id: 'c1', name: 'Bengaluru', timezone: 'Asia/Kolkata', is_active: true },
        [flag]: true,
      });
      const svc = new AdminGeoService(db as never, audit as never);
      await expect(svc.deleteCity('c1', 'admin-1')).rejects.toMatchObject<Partial<AppError>>({
        code: 'CITY_IN_USE',
      });
      expect(deletedTables).toEqual([]);
    }
  });

  it('throws not found when deleting a missing city', async () => {
    const { db } = makeDb({ city: null });
    const svc = new AdminGeoService(db as never, audit as never);
    await expect(svc.deleteCity('missing', 'admin-1')).rejects.toMatchObject<Partial<AppError>>({
      code: 'NOT_FOUND',
    });
  });

  it('deletes an unused zone and blocks deleting a zone in use', async () => {
    const unused = makeDb({
      zone: { id: 'z1', city_id: 'c1', name: 'Old Zone', is_active: true },
    });
    const svc1 = new AdminGeoService(unused.db as never, audit as never);
    await svc1.deleteZone('z1', 'admin-1');
    expect(unused.deletedTables).toEqual(['zones']);

    const inUse = makeDb({
      zone: { id: 'z1', city_id: 'c1', name: 'Old Zone', is_active: true },
      hasOrder: true,
    });
    const svc2 = new AdminGeoService(inUse.db as never, audit as never);
    await expect(svc2.deleteZone('z1', 'admin-1')).rejects.toMatchObject<Partial<AppError>>({
      code: 'ZONE_IN_USE',
    });
    expect(inUse.deletedTables).toEqual([]);
  });
});
