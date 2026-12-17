import { RazorpayPaymentProvider } from './razorpay-payment-provider';

const provider = new RazorpayPaymentProvider('fixture', 'fixture', 'fixture');
const captured = {
  id: 'pay_1', order_id: 'order_1', status: 'captured', amount: 900, currency: 'INR', method: 'upi',
};
const refund = { id: 'rfnd_1', payment_id: 'pay_1', status: 'pending', amount: 900, currency: 'INR' };
const input = {
  providerPaymentId: 'pay_1', amountPaise: 900,
  idempotencyKey: 'd58bb24f-6767-46b6-9d6a-857be9a7fa58',
  notes: { orderId: 'order_1' },
};
const fixture = (data: unknown) =>
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(data));

afterEach(() => jest.restoreAllMocks());

describe('Razorpay adapter, isolated HTTP contract', () => {
  it('returns the amount reported by the gateway, not the requested amount', async () => {
    fixture({ items: [captured] });
    await expect(provider.findCapturedPayment('order_1')).resolves.toEqual({
      amountPaise: 900, method: 'upi', providerPaymentId: 'pay_1',
    });
  });

  it('does not treat authorization as capture', async () => {
    fixture({ items: [{ ...captured, status: 'authorized' }] });
    await expect(provider.findCapturedPayment('order_1')).resolves.toBeNull();
  });

  it.each([{ currency: 'EUR' }, { order_id: 'order_2' }])('requires a matching INR order', async patch => {
    fixture({ items: [{ ...captured, ...patch }] });
    await expect(provider.findCapturedPayment('order_1')).rejects.toThrow('Unexpected gateway capture');
  });

  it('checks order creation totals', async () => {
    fixture({ id: 'order_1', amount: 910, currency: 'INR' });
    await expect(provider.createOrder({ amountPaise: 900, receipt: 'ref', notes: {} })).rejects.toThrow('amount mismatch');
  });

  it('uses the same exact body and refund UUID for retries, and tracks pending distinctly', async () => {
    const fetch = fixture(refund);
    await expect(provider.refund(input)).resolves.toEqual({ providerRefundId: refund.id, status: 'pending' });
    await provider.refund(input);
    const first = fetch.mock.calls[0][1];
    const second = fetch.mock.calls[1][1];
    expect(first?.headers).toMatchObject({ 'X-Refund-Idempotency': input.idempotencyKey });
    expect(second?.headers).toEqual(first?.headers);
    expect(second?.body).toBe(first?.body);
    expect(first?.signal).toBeDefined();
    expect(first?.redirect).toBe('error');
  });

  it('reconciles an acknowledged refund with GET only', async () => {
    const fetch = fixture({ ...refund, status: 'processed' });
    await expect(provider.checkRefund({ ...input, providerRefundId: refund.id })).resolves.toMatchObject({status: 'processed'});
    expect(fetch).toHaveBeenCalledWith('https://api.razorpay.com/v1/refunds/rfnd_1', expect.objectContaining({ method: 'GET' }));
  });

  it.each([{ amount: 100 }, { payment_id: 'pay_2' }])('checks the payment and refunded amount', async patch => {
    fixture({ ...refund, ...patch });
    await expect(provider.refund(input)).rejects.toThrow('Unexpected gateway refund');
  });
});
