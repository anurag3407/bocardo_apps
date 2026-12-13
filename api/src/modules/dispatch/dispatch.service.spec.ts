jest.mock('kysely', () => ({
  sql: () => ({
    execute: jest.fn(async () => ({ rows: [] })),
  }),
}));

import { MemoryKvStore } from '../../infra/kv/memory-kv-store';
import type { Order } from '../../infra/database/db.types';
import { DispatchService } from './dispatch.service';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    short_code: 'BRC001',
    customer_id: 'cust-1',
    restaurant_id: 'rest-1',
    rider_id: null,
    city_id: 'city-1',
    zone_id: 'zone-1',
    status: 'READY',
    dispatch_status: 'UNASSIGNED',
    payment_method: 'online',
    payment_status: 'captured',
    delivery_address: {
      label: 'home',
      line1: '1 Main',
      line2: null,
      landmark: null,
      city: 'Patna',
      pincode: '800001',
      lat: 25.6,
      lng: 85.1,
      contactName: 'Customer',
      contactPhone: '919999999999',
    },
    pickup_lat: 25.61,
    pickup_lng: 85.11,
    drop_lat: 25.6,
    drop_lng: 85.1,
    distance_m: 1500,
    item_total_paise: 40000,
    packaging_fee_paise: 1000,
    delivery_fee_paise: 3000,
    platform_fee_paise: 500,
    discount_paise: 0,
    tax_paise: 2000,
    tip_paise: 0,
    total_paise: 46500,
    pricing: {},
    coupon_id: null,
    prep_minutes: 15,
    estimated_delivery_at: null,
    delivery_otp_hash: 'hash',
    delivery_proof_url: null,
    delivery_proof_lat: null,
    delivery_proof_lng: null,
    customer_note: null,
    cancel_reason: null,
    cancelled_by: null,
    placed_at: new Date(),
    accepted_at: new Date(),
    ready_at: new Date(),
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    version: 3,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as Order;
}

function makeChain(result: unknown) {
  const chain: Record<string, jest.Mock> = {};
  const self = () => chain;
  for (const method of [
    'selectAll',
    'select',
    'innerJoin',
    'where',
    'orderBy',
    'limit',
    'set',
    'values',
    'returning',
  ]) {
    chain[method] = jest.fn(self);
  }
  chain.executeTakeFirst = jest.fn(async () => (Array.isArray(result) ? result[0] : result));
  chain.executeTakeFirstOrThrow = jest.fn(async () => (Array.isArray(result) ? result[0] : result));
  chain.execute = jest.fn(async () => (Array.isArray(result) ? result : []));
  return chain;
}

function setup(order: Order | undefined, options?: { offeredRiderIds?: string[]; dbRiders?: unknown[] }) {
  const kv = new MemoryKvStore();
  const dbSelectFrom = jest.fn((table: string) => {
    if (table.startsWith('orders')) return makeChain(Array.isArray(order) ? order : order);
    if (table === 'rider_offers') {
      return makeChain(
        (options?.offeredRiderIds ?? []).map((id) => ({ rider_id: id })),
      );
    }
    if (table.startsWith('riders')) return makeChain(options?.dbRiders ?? []);
    if (table === 'restaurants') {
      return makeChain({ name: 'Biryani Bros', address_line: '12 Main Rd' });
    }
    return makeChain(undefined);
  });

  const db = { selectFrom: dbSelectFrom };
  const geo = { etaToDestination: jest.fn(async (origins: unknown[]) => origins.map(() => ({ durationS: 180, distanceM: 900 }))) };

  const txUpdatedOrder = order ? { ...order, dispatch_status: 'SEARCHING' as const } : undefined;
  const tx = {
    selectFrom: jest.fn((table: string) => {
      if (table === 'rider_offers') return makeChain(undefined);
      return makeChain(undefined);
    }),
    insertInto: jest.fn(() => makeChain({ id: 'offer-1' })),
    updateTable: jest.fn(() => makeChain(undefined)),
  };

  const workflow = {
    run: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    lock: jest.fn(async () => order),
    setDispatch: jest.fn(async (_t: unknown, args: { to: string }) => ({
      ...txUpdatedOrder,
      dispatch_status: args.to,
    })),
    recordEvent: jest.fn(async () => undefined),
  };

  const outbox = {
    enqueue: jest.fn(async () => undefined),
    enqueueBatch: jest.fn(async (_tx: unknown, _items: Array<{ topic: string }>) => undefined),
  };

  const pool = {
    snapshots: jest.fn(async (ids: string[]) =>
      ids.map(() => ({
        location: { lat: 25.61, lng: 85.11, heading: null, speedMps: null, at: new Date().toISOString() },
        idleSeconds: 120,
      })),
    ),
    markBusy: jest.fn(async () => undefined),
    markIdle: jest.fn(async () => undefined),
  };

  const config = {
    get: jest.fn(async () => ({
      radiiMeters: [2000, 4000, 7000],
      maxAttempts: 8,
      offerTimeoutSeconds: 45,
      retryDelaySeconds: 30,
    })),
  };

  const service = new DispatchService(
    db as never,
    kv,
    geo as never,
    workflow as never,
    outbox as never,
    pool as never,
    config as never,
  );

  return { service, kv, dbSelectFrom, workflow, outbox, tx };
}

describe('DispatchService timing and retry loop hardening', () => {
  it('ignores stale dispatch.start when order is already SEARCHING or FAILED', async () => {
    const order = makeOrder({ dispatch_status: 'SEARCHING' });
    const { service, kv, workflow } = setup(order);

    await service.start(order.id, 'start');

    expect(await kv.get(`dispatch:attempts:${order.id}`)).toBeNull();
    expect(workflow.setDispatch).not.toHaveBeenCalled();
  });

  it('prevents healStuckSearches watchdog from colliding when QStash dispatch.retry is pending', async () => {
    const order = makeOrder({ dispatch_status: 'UNASSIGNED' });
    const { service, kv, outbox } = setup(order);

    // Attempt 1 finds 0 candidates -> transitions UNASSIGNED -> SEARCHING & marks retry pending.
    await service.start(order.id, 'start');
    expect(await kv.get(`dispatch:attempts:${order.id}`)).toBe(1);
    expect(await kv.get(`dispatch:retry-pending:${order.id}`)).toBe(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      'job.schedule',
      expect.objectContaining({ name: 'dispatch.retry', payload: { orderId: order.id } }),
    );

    // Watchdog runs while order is SEARCHING and retry is still pending -> must skip!
    order.dispatch_status = 'SEARCHING';
    await service.start(order.id, 'watchdog');
    expect(await kv.get(`dispatch:attempts:${order.id}`)).toBe(1);

    // Actual scheduled QStash retry proceeds cleanly and consumes retry-pending marker.
    await service.start(order.id, 'retry');
    expect(await kv.get(`dispatch:attempts:${order.id}`)).toBe(2);
  });

  it('keeps FAILED orders FAILED without notification churn when 0 candidates exist, then respects cooldown', async () => {
    const order = makeOrder({ dispatch_status: 'FAILED' });
    const { service, kv, workflow, dbSelectFrom } = setup(order);

    await service.start(order.id, 'watchdog');

    expect(workflow.setDispatch).not.toHaveBeenCalled();
    expect(workflow.run).not.toHaveBeenCalled();
    expect(await kv.get(`dispatch:failed-cooldown:${order.id}`)).toBe(1);
    expect(await kv.get(`dispatch:waiting:${order.city_id}`)).toBe(1);

    // Second watchdog tick during cooldown stops before even checking candidates.
    dbSelectFrom.mockClear();
    await service.start(order.id, 'watchdog');
    // Only initial parallel [order, liveOffer] reads run; no offer/workflow writes.
    expect(workflow.run).not.toHaveBeenCalled();
  });

  it('transitions UNASSIGNED -> SEARCHING and batches offer outbox writes in one transaction when candidate exists', async () => {
    const order = makeOrder({ dispatch_status: 'UNASSIGNED' });
    const { service, kv, workflow, outbox } = setup(order, {
      dbRiders: [
        {
          id: 'rider-1',
          rating_avg: 4.8,
          rating_count: 20,
          offers_received: 5,
          offers_accepted: 5,
          last_lat: 25.61,
          last_lng: 85.11,
          last_seen_at: new Date(),
        },
      ],
    });
    await kv.geoAdd('riders:geo:city-1', 'rider-1', 85.11, 25.61);
    await kv.sadd('riders:idle:city-1', 'rider-1');

    await service.start(order.id, 'start');

    expect(workflow.run).toHaveBeenCalledTimes(1);
    expect(workflow.setDispatch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: order.id,
        to: 'SEARCHING',
        lockedOrder: order,
      }),
    );
    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1);
    const batched = outbox.enqueueBatch.mock.calls[0][1] as Array<{ topic: string }>;
    expect(batched.map((i) => i.topic)).toEqual(['realtime.publish', 'push.user', 'job.schedule']);
  });

  it('skips DB queries in wakeCity unless dispatch:waiting city key is set', async () => {
    const order = makeOrder({ dispatch_status: 'FAILED' });
    const { service, dbSelectFrom } = setup(order);

    await service.wakeCity('city-1');
    expect(dbSelectFrom).not.toHaveBeenCalled();
  });
});
