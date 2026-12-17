import { isApiError } from '@/core/api/api-error';
import { ordersDetail } from '@/core/api/generated/orders/orders';
import { paymentsVerify } from '@/core/api/generated/payments/payments';
import type { CheckoutResult } from '@/core/payments/checkout';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PAID_STATUSES = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'] as const;
const DEAD_STATUSES = ['CANCELLED', 'PAYMENT_FAILED', 'REJECTED', 'UNDELIVERED'] as const;

/**
 * Checks whether the Razorpay webhook already confirmed the order after an
 * uncertain SDK callback (e.g. network switch while returning from a UPI app).
 */
export async function checkOrderPaidViaWebhook(orderId: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const order = await ordersDetail(orderId);
      if ((PAID_STATUSES as readonly string[]).includes(order.status)) return true;
      if ((DEAD_STATUSES as readonly string[]).includes(order.status)) return false;
    } catch {
      // ignore transient fetch errors while checking
    }
    if (i === 0) await sleep(800);
  }
  return false;
}

/**
 * Verifies a completed Razorpay checkout with the API, retrying transient network/5xx
 * errors and falling back to order status (in case the webhook already captured it).
 */
export async function verifyPaymentWithRetry(
  orderId: string,
  paid: CheckoutResult,
  attempts = 3,
): Promise<'verified' | 'pending_webhook'> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const order = await paymentsVerify({ orderId, ...paid });
      if ((PAID_STATUSES as readonly string[]).includes(order.status)) return 'verified';
      if ((DEAD_STATUSES as readonly string[]).includes(order.status)) {
        throw new Error('This order is closed. Any late payment will be refunded automatically.');
      }
      // Older API versions can return a pending order with HTTP 200.
      if (i < attempts - 1) await sleep(600 * (i + 1));
      lastErr = undefined;
    } catch (e) {
      lastErr = e;
      if (
        isApiError(e, 'PAYMENT_SIGNATURE_INVALID') ||
        isApiError(e, 'PAYMENT_MISMATCH') ||
        isApiError(e, 'ORDER_CLOSED') ||
        isApiError(e, 'NOT_FOUND')
      ) throw e;
      try {
        const order = await ordersDetail(orderId);
        if ((PAID_STATUSES as readonly string[]).includes(order.status)) return 'verified';
        if ((DEAD_STATUSES as readonly string[]).includes(order.status)) {
          throw new Error(
            'This payment was received after the order closed. Any amount debited will be refunded automatically.',
          );
        }
        // PAYMENT_PENDING: the webhook may still be in flight.
      } catch (fallbackErr) {
        if (!isApiError(fallbackErr)) throw fallbackErr;
      }
      if (i < attempts - 1) await sleep(600 * (i + 1));
    }
  }
  if (isApiError(lastErr, 'PAYMENT_CAPTURE_PENDING') || isApiError(lastErr, 'RATE_LIMITED')) {
    return 'pending_webhook';
  }
  if (lastErr && isApiError(lastErr) && !lastErr.isNetwork && lastErr.status < 500) {
    throw lastErr;
  }
  return 'pending_webhook';
}
