jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import type { Order } from '../../infra/database/db.types';
import { OrderNotifier } from './order-notifier';

function makeOrder(overrides: Partial<Order & { restaurant_name: string }> = {}) {
  return {
    id: 'order-1',
    short_code: 'BRC777',
    customer_id: 'cust-1',
    restaurant_id: 'rest-1',
    restaurant_name: 'Spice Club',
    rider_id: null,
    city_id: 'city-1',
    zone_id: 'zone-1',
    status: 'ACCEPTED',
    dispatch_status: 'UNASSIGNED',
    payment_method: 'cod',
    payment_status: 'pending',
    total_paise: 42000,
    version: 2,
    estimated_delivery_at: null,
    ...overrides,
  };
}

function setup(order = makeOrder()) {
  const db = {
    selectFrom: jest.fn(() => ({
      innerJoin: jest.fn().mockReturnThis(),
      selectAll: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      executeTakeFirstOrThrow: jest.fn(async () => order),
    })),
  };
  let handler: ((p: Record<string, unknown>) => Promise<void>) | null = null;
  const registry = {
    on: jest.fn((topic: string, fn: (p: Record<string, unknown>) => Promise<void>) => {
      if (topic === 'order.status_changed') handler = fn;
    }),
  };
  const realtime = { publish: jest.fn(async () => undefined) };
  const notifications = {
    notifyUser: jest.fn(async () => undefined),
    notifyRestaurantStaff: jest.fn(async () => undefined),
  };
  const notifier = new OrderNotifier(
    db as never,
    { APP_SECRET: 'test-app-secret-123456' } as never,
    registry as never,
    realtime as never,
    notifications as never,
  );
  notifier.onModuleInit();
  return { fire: handler!, notifications, realtime };
}

describe('OrderNotifier auto-accept notifications', () => {
  it('alerts restaurant on orders channel and confirms customer on PAYMENT_PENDING -> ACCEPTED', async () => {
    const { fire, notifications, realtime } = setup();

    await fire({ orderId: 'order-1', from: 'PAYMENT_PENDING', to: 'ACCEPTED', actorType: 'system' });

    expect(realtime.publish).toHaveBeenCalledTimes(1);
    expect(notifications.notifyRestaurantStaff).toHaveBeenCalledWith(
      'rest-1',
      expect.objectContaining({
        title: 'New order #BRC777',
        channel: 'orders',
      }),
    );
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      'cust-1',
      'customer',
      expect.objectContaining({ title: 'Order confirmed' }),
    );
  });

  it('does not re-push restaurant on legacy PLACED -> ACCEPTED transition', async () => {
    const { fire, notifications } = setup();

    await fire({ orderId: 'order-1', from: 'PLACED', to: 'ACCEPTED', actorType: 'restaurant' });

    expect(notifications.notifyRestaurantStaff).not.toHaveBeenCalled();
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      'cust-1',
      'customer',
      expect.objectContaining({ title: 'Order confirmed' }),
    );
  });
});
