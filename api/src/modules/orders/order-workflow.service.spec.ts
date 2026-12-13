jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import type { Order } from '../../infra/database/db.types';
import { ORDER_TIMEOUTS, OrderWorkflow } from './order-workflow.service';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    short_code: 'BRC001',
    customer_id: 'cust-1',
    restaurant_id: 'rest-1',
    rider_id: null,
    city_id: 'city-1',
    zone_id: 'zone-1',
    status: 'ACCEPTED',
    dispatch_status: 'UNASSIGNED',
    payment_method: 'cod',
    payment_status: 'pending',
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
    prep_minutes: 20,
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
    ready_at: null,
    picked_up_at: null,
    delivered_at: null,
    cancelled_at: null,
    version: 2,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as Order;
}

function setup(currentOrder: Order) {
  let updatedOrder = currentOrder;
  const tx = {
    selectFrom: jest.fn(() => ({
      selectAll: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      forUpdate: jest.fn().mockReturnThis(),
      executeTakeFirst: jest.fn(async () => currentOrder),
    })),
    updateTable: jest.fn(() => ({
      set: jest.fn((patch: Record<string, unknown>) => {
        updatedOrder = {
          ...currentOrder,
          ...patch,
          status: (patch.status as Order['status']) ?? currentOrder.status,
          dispatch_status:
            (patch.dispatch_status as Order['dispatch_status']) ?? currentOrder.dispatch_status,
        } as Order;
        return {
          where: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              returningAll: jest.fn().mockReturnValue({
                executeTakeFirst: jest.fn(async () => updatedOrder),
              }),
            }),
            returningAll: jest.fn().mockReturnValue({
              executeTakeFirstOrThrow: jest.fn(async () => updatedOrder),
            }),
          }),
        };
      }),
    })),
    insertInto: jest.fn(() => ({
      values: jest.fn(() => ({
        execute: jest.fn(async () => undefined),
      })),
    })),
  };
  const outbox = {
    enqueue: jest.fn(async () => undefined),
    enqueueBatch: jest.fn(async () => undefined),
  };
  const processor = { poke: jest.fn() };
  const db = { transaction: jest.fn(() => ({ execute: (fn: (t: unknown) => unknown) => fn(tx) })) };
  const workflow = new OrderWorkflow(db as never, outbox as never, processor as never);
  return { workflow, tx, outbox };
}

describe('OrderWorkflow dispatch follow-ups & lock reuse', () => {
  it('immediately enqueues dispatch.start (delay 0) alongside status change when READY & UNASSIGNED', async () => {
    const order = makeOrder({ status: 'ACCEPTED', dispatch_status: 'UNASSIGNED', rider_id: null });
    const { workflow, tx, outbox } = setup(order);

    await workflow.transition(tx as never, {
      orderId: order.id,
      to: 'READY',
      from: ['ACCEPTED'],
      actor: { type: 'restaurant', id: 'partner-1' },
    });

    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1);
    expect(outbox.enqueueBatch).toHaveBeenCalledWith(tx, [
      {
        topic: 'order.status_changed',
        payload: { orderId: 'order-1', from: 'ACCEPTED', to: 'READY', actorType: 'restaurant' },
      },
      { topic: 'dispatch.start', payload: { orderId: 'order-1' } },
    ]);
  });

  it('does not enqueue duplicate dispatch.start on READY when already SEARCHING or assigned', async () => {
    const order = makeOrder({ status: 'ACCEPTED', dispatch_status: 'SEARCHING', rider_id: null });
    const { workflow, tx, outbox } = setup(order);

    await workflow.transition(tx as never, {
      orderId: order.id,
      to: 'READY',
      from: ['ACCEPTED'],
      actor: { type: 'restaurant', id: 'partner-1' },
    });

    expect(outbox.enqueueBatch).toHaveBeenCalledWith(tx, [
      {
        topic: 'order.status_changed',
        payload: { orderId: 'order-1', from: 'ACCEPTED', to: 'READY', actorType: 'restaurant' },
      },
    ]);
  });

  it('delays dispatch.start on ACCEPTED by prep_minutes - dispatchLeadSeconds in one batch', async () => {
    const order = makeOrder({ status: 'PLACED', dispatch_status: 'UNASSIGNED', prep_minutes: 20 });
    const { workflow, tx, outbox } = setup(order);

    await workflow.transition(tx as never, {
      orderId: order.id,
      to: 'ACCEPTED',
      from: ['PLACED'],
      actor: { type: 'restaurant', id: 'partner-1' },
    });

    expect(outbox.enqueueBatch).toHaveBeenCalledWith(tx, [
      {
        topic: 'order.status_changed',
        payload: { orderId: 'order-1', from: 'PLACED', to: 'ACCEPTED', actorType: 'restaurant' },
      },
      {
        topic: 'dispatch.start',
        payload: { orderId: 'order-1' },
        delaySeconds: 20 * 60 - ORDER_TIMEOUTS.dispatchLeadSeconds,
      },
    ]);
  });

  it('skips duplicate SELECT FOR UPDATE when lockedOrder is passed to transition / setDispatch', async () => {
    const order = makeOrder({ status: 'ACCEPTED', dispatch_status: 'ASSIGNED', rider_id: 'rider-1' });
    const { workflow, tx } = setup(order);

    await workflow.setDispatch(tx as never, {
      orderId: order.id,
      to: 'AT_RESTAURANT',
      from: ['ASSIGNED'],
      actor: { type: 'rider', id: 'rider-1' },
      lockedOrder: order,
    });

    expect(tx.selectFrom).not.toHaveBeenCalled();
  });
});
