jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import type { Order } from '../../infra/database/db.types';
import { RidersService } from './riders.service';

function makeOrderRow(id: string, shortCode: string, overrides: Partial<Order> = {}) {
  return {
    id,
    short_code: shortCode,
    customer_id: 'cust-1',
    restaurant_id: 'rest-1',
    rider_id: 'rider-1',
    city_id: 'city-1',
    zone_id: 'zone-1',
    status: 'DELIVERED' as const,
    dispatch_status: 'DONE' as const,
    payment_method: 'cod' as const,
    payment_status: 'captured' as const,
    delivery_address: {
      label: 'home',
      line1: '12 Main Rd',
      line2: null,
      landmark: null,
      city: 'Patna',
      pincode: '800001',
      lat: 25.6,
      lng: 85.1,
      contactName: 'Anurag',
      contactPhone: '919999999999',
    },
    pickup_lat: 25.61,
    pickup_lng: 85.11,
    drop_lat: 25.6,
    drop_lng: 85.1,
    distance_m: 1200,
    item_total_paise: 30000,
    packaging_fee_paise: 1000,
    delivery_fee_paise: 2500,
    platform_fee_paise: 500,
    discount_paise: 0,
    tax_paise: 1500,
    tip_paise: 1000,
    total_paise: 36500,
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
    placed_at: new Date('2026-12-12T10:00:00Z'),
    accepted_at: new Date('2026-12-12T10:01:00Z'),
    ready_at: new Date('2026-12-12T10:10:00Z'),
    picked_up_at: new Date('2026-12-12T10:12:00Z'),
    delivered_at: new Date('2026-12-12T10:25:00Z'),
    cancelled_at: null,
    version: 5,
    created_at: new Date('2026-12-12T10:00:00Z'),
    updated_at: new Date('2026-12-12T10:25:00Z'),
    ...overrides,
  };
}

describe('RidersService batched queries', () => {
  it('loads rider order history in bulk without N+1 per-order queries', async () => {
    const historyRows = [
      {
        ...makeOrderRow('o1', 'BRC101'),
        rest_id: 'rest-1',
        rest_name: 'Spice Club',
        rest_phone: '9999999999',
        rest_address_line: 'Boring Rd',
        rest_lat: 25.61,
        rest_lng: 85.11,
      },
      {
        ...makeOrderRow('o2', 'BRC102', { status: 'CANCELLED', dispatch_status: 'DONE', created_at: new Date('2026-12-12T09:00:00Z') }),
        rest_id: 'rest-1',
        rest_name: 'Spice Club',
        rest_phone: '9999999999',
        rest_address_line: 'Boring Rd',
        rest_lat: 25.61,
        rest_lng: 85.11,
      },
    ];

    const selectFrom = jest.fn((table: string) => {
      const chain: Record<string, jest.Mock> = {};
      for (const m of ['innerJoin', 'selectAll', 'select', 'where', 'orderBy', 'limit']) {
        chain[m] = jest.fn(() => chain);
      }
      chain.execute = jest.fn(async () => {
        if (table === 'orders as o') return historyRows;
        if (table === 'order_items') {
          return [
            { order_id: 'o1', name: 'Paneer Tikka', variant_name: 'Full', quantity: 1 },
            { order_id: 'o2', name: 'Naan', variant_name: null, quantity: 2 },
          ];
        }
        if (table === 'rider_offers') {
          return [
            { order_id: 'o1', payout_paise: 3500 },
            { order_id: 'o2', payout_paise: 2500 },
          ];
        }
        return [];
      });
      return chain;
    });

    const service = new RidersService(
      { selectFrom } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: jest.fn(async () => ({ proofPhotoRequired: true })) } as never,
      {} as never,
    );

    const page = await service.history('rider-1', undefined, 20);

    expect(page.items).toHaveLength(2);
    expect(page.items[0].payoutPaise).toBe(4500);
    expect(page.items[0].items).toEqual([{ name: 'Paneer Tikka', variantName: 'Full', quantity: 1 }]);
    expect(page.nextCursor).toBeNull();
    // Only 3 table reads total (orders+restaurants, order_items, rider_offers) regardless of page size.
    expect(selectFrom).toHaveBeenCalledTimes(3);
  });
});
