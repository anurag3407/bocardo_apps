import { isApiError } from '@/core/api/api-error';
import { ordersDetail } from '@/core/api/generated/orders/orders';
import { paymentsVerify } from '@/core/api/generated/payments/payments';
import type { CheckoutResult } from '@/core/payments/checkout';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
      await paymentsVerify({ orderId, ...paid });
      return 'verified';
    } catch (e) {
      lastErr = e;
      if (isApiError(e, 'PAYMENT_SIGNATURE_INVALID') || isApiError(e, 'NOT_FOUND')) throw e;
      try {
        const order = await ordersDetail(orderId);
        if (order.status !== 'PAYMENT_PENDING') return 'verified';
      } catch {
        // ignore fallback lookup error and retry verify
      }
      if (i < attempts - 1) await sleep(600 * (i + 1));
    }
  }
  if (lastErr && isApiError(lastErr) && !lastErr.isNetwork && lastErr.status < 500) {
    throw lastErr;
  }
  return 'pending_webhook';
}
