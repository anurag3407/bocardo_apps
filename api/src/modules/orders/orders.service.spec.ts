import { AppError } from '../../common/errors/app-error';

jest.mock('kysely', () => ({
  sql: () => ({}),
}));
import type { Order } from '../../infra/database/db.types';
import type { Env } from '../../config/env';
import type { PaymentProvider } from '../../infra/payments/payment-provider';
import type { OutboxService } from '../../platform/outbox/outbox.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { CouponsService } from '../promotions/coupons.service';
import type { OrderReader } from './order-reader.service';
import type { OrderWorkflow } from './order-workflow.service';
import { OrdersService } from './orders.service';
import type { QuoteService, StoredQuote } from './quote.service';

function makeQuote(overrides: Partial<StoredQuote> = {}): StoredQuote {
  return {
    id: '00000000-0000-0000-0000-000000000010',
    userId: 'user-1',
    restaurantId: 'rest-1',
    restaurantName: 'Biryani Bros',
    cityId: 'city-1',
    zoneId: 'zone-1',
    address: {
      label: 'home',
      line1: '12 Main Rd',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      pincode: '560001',
      lat: 12.93,
      lng: 77.62,
      contactName: 'Test User',
      contactPhone: '919999900001',
    },
    pickup: { lat: 12.93, lng: 77.62 },
    distanceM: 1200,
    travelSeconds: 300,
    prepMinutes: 20,
    lines: [
      {
        menuItemId: 'item-1',
        name: 'Chicken Biryani',
        variantId: null,
        variantName: null,
        addons: [],
        isVeg: false,
        unitPricePaise: 29900,
        quantity: 1,
        lineTotalPaise: 29900,
      },
    ],
    pricing: {
      itemTotalPaise: 29900,
      packagingFeePaise: 1000,
      deliveryFeePaise: 3000,
      deliveryFeeWaivedPaise: 0,
      rainSurchargePaise: 0,
      platformFeePaise: 500,
      discountPaise: 5000,
      taxPaise: 1500,
      tipPaise: 0,
      totalPaise: 30900,
      surgeMultiplier: 1,
      couponCode: 'SAVE50',
    },
    couponId: 'coupon-1',
    codAvailable: true,
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    ...overrides,
  };
}

describe('OrdersService', () => {
  function setup() {
    const insertedOrders: unknown[] = [];
    const executeTakeFirstOrThrow = jest.fn(async () => ({
      id: 'new-order-1',
      short_code: 'BRC123',
      payment_method: 'cod',
      total_paise: 30900,
    }));
    const tx = {
      insertInto: jest.fn(() => ({
        values: jest.fn((v: unknown) => {
          if (v && typeof v === 'object' && 'short_code' in v) insertedOrders.push(v);
          return {
            execute: jest.fn(async () => undefined),
            onConflict: jest.fn(() => ({
              returning: jest.fn(() => ({
                executeTakeFirst: jest.fn(async () => ({ id: 'order-1' })),
              })),
            })),
          };
        }),
      })),
      selectFrom: jest.fn(() => ({
        selectAll: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        forShare: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        executeTakeFirst: jest.fn(async () => ({id: 'active'})),
        executeTakeFirstOrThrow,
      })),
    };

    const db = {
      selectFrom: jest.fn(() => ({
        selectAll: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        executeTakeFirst: jest.fn(async () => ({ id: 'order-1', customer_id: 'user-1' })),
      })),
    };

    const workflow = {
      run: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
      lock: jest.fn(),
      transition: jest.fn(async (_t: unknown, args: { orderId: string; to: string }) => ({
        id: args.orderId,
        short_code: 'BRC123',
        status: args.to,
        payment_method: 'cod',
        total_paise: 30900,
      })) as jest.Mock,
      recordEvent: jest.fn(async () => undefined),
    };

    const coupons = {
      evaluate: jest.fn(async () => ({ id: 'coupon-1', code: 'SAVE50' })),
      redeem: jest.fn(async () => undefined),
      releaseInTx: jest.fn(async () => undefined),
    };

    const quotes = {
      consume: jest.fn(async () => makeQuote()),
      release: jest.fn(async () => undefined),
    };

    const catalog = {
      availabilityOf: jest.fn(async () => ({ availability: { isOpen: true } })),
    };

    const reader = {
      customerView: jest.fn(async (id: string) => ({ id, status: 'PLACED' })),
    };

    const payments = {
      name: 'mock',
      createOrder: jest.fn(async () => ({
        providerOrderId: 'order_mock_1',
        amountPaise: 30900,
        currency: 'INR',
        publicKey: 'rzp_test_mock',
      })),
    };

    const outbox = { enqueue: jest.fn(async () => undefined) };
    const env = { APP_SECRET: 'test-app-secret-123456' } as unknown as Env;

    const service = new OrdersService(
      db as never,
      env,
      payments as unknown as PaymentProvider,
      workflow as unknown as OrderWorkflow,
      reader as unknown as OrderReader,
      quotes as unknown as QuoteService,
      catalog as unknown as CatalogService,
      coupons as unknown as CouponsService,
      outbox as unknown as OutboxService,
    );

    return { service, workflow, coupons, quotes, reader, insertedOrders };
  }

  it('cancels replacePendingOrderId and releases coupon synchronously before placing the new order', async () => {
    const { service, workflow, coupons } = setup();
    workflow.lock.mockResolvedValueOnce({
      id: 'prev-pending-1',
      customer_id: 'user-1',
      status: 'PAYMENT_PENDING',
    } as Order);

    const res = await service.place('user-1', {
      quoteId: '00000000-0000-0000-0000-000000000010',
      paymentMethod: 'cod',
      replacePendingOrderId: 'prev-pending-1',
    });

    expect(workflow.transition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: 'prev-pending-1',
        to: 'CANCELLED',
        patch: { cancel_reason: 'Checkout updated', cancelled_by: 'customer' },
      }),
    );
    expect(coupons.releaseInTx).toHaveBeenCalledWith(expect.anything(), 'prev-pending-1');
    expect(coupons.evaluate).toHaveBeenCalled();
    expect(coupons.redeem).toHaveBeenCalled();
    expect(res.payment).toBeNull();
  });

  it('rejects with ORDER_ALREADY_PAID and releases quote if replacePendingOrderId was already placed by webhook', async () => {
    const { service, workflow, quotes, coupons } = setup();
    workflow.lock.mockResolvedValueOnce({
      id: 'prev-paid-1',
      customer_id: 'user-1',
      status: 'PLACED',
    } as Order);

    await expect(
      service.place('user-1', {
        quoteId: '00000000-0000-0000-0000-000000000010',
        paymentMethod: 'online',
        replacePendingOrderId: 'prev-paid-1',
      }),
    ).rejects.toMatchObject({
      code: 'ORDER_ALREADY_PAID',
      details: { orderId: 'prev-paid-1' },
    });

    expect(quotes.release).toHaveBeenCalledWith('00000000-0000-0000-0000-000000000010');
    expect(coupons.redeem).not.toHaveBeenCalled();
  });

  it('releases coupon synchronously when customer cancels an order', async () => {
    const { service, workflow, coupons } = setup();
    await service.cancelByCustomer('user-1', 'order-1', 'Changed my mind');

    expect(workflow.transition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: 'order-1',
        to: 'CANCELLED',
        from: ['PAYMENT_PENDING', 'PLACED'],
      }),
    );
    expect(coupons.releaseInTx).toHaveBeenCalledWith(expect.anything(), 'order-1');
  });

  it('auto-accepts COD orders directly into ACCEPTED with placed_at stamped', async () => {
    const { service, workflow } = setup();

    await service.place('user-1', {
      quoteId: '00000000-0000-0000-0000-000000000010',
      paymentMethod: 'cod',
    });

    expect(workflow.transition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        to: 'ACCEPTED',
        actor: { type: 'system', id: null },
        metadata: { autoAccepted: true },
        patch: expect.objectContaining({ placed_at: expect.any(Date) }),
      }),
    );
  });

  it('throws AppError.notFound if replacePendingOrderId belongs to another customer', async () => {
    const { service, workflow, quotes } = setup();
    workflow.lock.mockResolvedValueOnce({
      id: 'other-order',
      customer_id: 'other-user',
      status: 'PAYMENT_PENDING',
    } as Order);

    await expect(
      service.place('user-1', {
        quoteId: '00000000-0000-0000-0000-000000000010',
        paymentMethod: 'cod',
        replacePendingOrderId: 'other-order',
      }),
    ).rejects.toBeInstanceOf(AppError);

    expect(quotes.release).toHaveBeenCalled();
  });
});
