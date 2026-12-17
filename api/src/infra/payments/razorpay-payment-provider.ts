import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { CreatedPaymentOrder, PaymentProvider, ProviderRefund } from './payment-provider';

const safeEqualHex = (a: string, b: string) => {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
};

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const amount = z.number().int().positive();
const inrOrder = z.object({ id: identifier, amount, currency: z.literal('INR') });
const paymentList = z.object({
  items: z.array(z.object({
    id: identifier,
    status: z.string(),
    order_id: identifier,
    amount,
    currency: z.string(),
    method: z.string().nullish(),
  })),
});
const refundRecord = z.object({
  id: identifier,
  payment_id: identifier,
  amount,
  currency: z.literal('INR'),
  status: z.enum(['pending', 'processed', 'failed']),
});

export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;

  get publicKey() {
    return this.keyId;
  }

  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret?: string,
  ) {}

  /** Fixed origin, no redirects, and a deadline covering both headers and the response body. */
  private async request(path: string, body?: unknown, refundKey?: string): Promise<unknown> {
    const credentials = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64');
    const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/json',
        ...(refundKey ? { 'X-Refund-Idempotency': refundKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Payment gateway returned HTTP ${response.status}`);
    }
    return response.json();
  }

  async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<CreatedPaymentOrder> {
    const order = inrOrder.parse(await this.request('orders', {
      amount: input.amountPaise,
      currency: 'INR',
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
    }));
    if (order.amount !== input.amountPaise) throw new Error('Gateway order amount mismatch');
    return {
      providerOrderId: order.id,
      amountPaise: Number(order.amount),
      currency: 'INR',
      publicKey: this.keyId,
    };
  }

  verifyPaymentSignature({
    providerOrderId,
    providerPaymentId,
    signature,
  }: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }) {
    const expected = createHmac('sha256', this.keySecret)
      .update(`${providerOrderId}|${providerPaymentId}`)
      .digest('hex');
    return safeEqualHex(expected, signature);
  }

  verifyWebhookSignature(rawBody: string, signature: string) {
    if (!this.webhookSecret) return false;
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
    return safeEqualHex(expected, signature);
  }

  async findCapturedPayment(providerOrderId: string) {
    const id = identifier.parse(providerOrderId);
    const { items } = paymentList.parse(await this.request(`orders/${id}/payments`));
    const captured = items.find((p) => p.status === 'captured');
    if (!captured) return null;
    if (captured.order_id !== id || captured.currency !== 'INR')
      throw new Error('Unexpected gateway capture');
    return {
      providerPaymentId: captured.id,
      amountPaise: captured.amount,
      method: captured.method ?? null,
    };
  }

  // https://razorpay.com/docs/api/refunds/create-normal/ requires the same key + body on retries.
  async refund(input: Parameters<PaymentProvider['refund']>[0]) {
    const id = identifier.parse(input.providerPaymentId);
    const raw = await this.request(
      `payments/${id}/refund`,
      { amount: input.amountPaise, speed: 'normal', notes: input.notes },
      z.uuid().parse(input.idempotencyKey),
    );
    return this.readRefund(raw, input);
  }

  async checkRefund(input: Parameters<PaymentProvider['checkRefund']>[0]) {
    const id = identifier.parse(input.providerRefundId);
    return this.readRefund(await this.request(`refunds/${id}`), input);
  }

  private readRefund(
    raw: unknown,
    expected: { providerPaymentId: string; amountPaise: number; providerRefundId?: string },
  ): ProviderRefund {
    const result = refundRecord.parse(raw);
    if (result.payment_id !== expected.providerPaymentId || result.amount !== expected.amountPaise ||
        (expected.providerRefundId && result.id !== expected.providerRefundId))
      throw new Error('Unexpected gateway refund');
    return { providerRefundId: result.id, status: result.status };
  }
}
