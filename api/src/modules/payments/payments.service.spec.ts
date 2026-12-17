import { PaymentsService } from './payments.service';

jest.mock('kysely', () => ({ sql: () => ({}) }));
jest.mock('../orders/order-reader.service', () => ({ OrderReader: class {} }));
jest.mock('../orders/order-workflow.service', () => ({ OrderWorkflow: class {} }));
jest.mock('./refunds.service', () => ({ RefundsService: class {} }));

const checkout = {
  orderId: 'order', providerOrderId: 'gateway-order', providerPaymentId: 'gateway-payment', signature: 'signed',
};
const payment = {
  id: 'attempt', order_id: checkout.orderId, customer_id: 'buyer', status: 'pending',
  provider: 'razorpay', amount_paise: 900, provider_payment_id: null,
};
const capture = { providerPaymentId: checkout.providerPaymentId, amountPaise: 900, method: 'upi' };

function fixture(status = 'PAYMENT_PENDING') {
  const query = {
    selectFrom: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
    selectAll: jest.fn().mockReturnThis(), forUpdate: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
    updateTable: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(),
    executeTakeFirst: jest.fn().mockResolvedValue(payment), execute: jest.fn(),
  };
  const gateway = {
    name: 'razorpay', verifyPaymentSignature: jest.fn().mockReturnValue(true),
    findCapturedPayment: jest.fn().mockResolvedValue(capture),
  };
  const workflow = {
    run: jest.fn((fn: (tx: unknown) => unknown) => fn(query)),
    lock: jest.fn().mockResolvedValue({
      id: checkout.orderId, payment_method: 'online', total_paise: 900, status, created_at: new Date(),
    }),
    transition: jest.fn(), recordEvent: jest.fn(),
  };
  const refunds = { refundPaymentFull: jest.fn() };
  const reader = { customerView: jest.fn().mockResolvedValue({ status: status === 'PAYMENT_PENDING' ? 'ACCEPTED' : status }) };
  const service = new PaymentsService(query as never, gateway as never, workflow as never, reader as never, refunds as never, {} as never);
  return { service, gateway, workflow, query, refunds };
}

describe('payment verification', () => {
  it('checks ownership and SDK signature before contacting the gateway', async () => {
    const { service, gateway } = fixture();
    await expect(service.verifyFromClient('other', checkout)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    gateway.verifyPaymentSignature.mockReturnValueOnce(false);
    await expect(service.verifyFromClient('buyer', checkout)).rejects.toMatchObject({ code: 'PAYMENT_SIGNATURE_INVALID' });
    expect(gateway.findCapturedPayment).not.toHaveBeenCalled();
  });

  it('keeps a signed but unsettled checkout pending', async () => {
    const { service, gateway, workflow } = fixture();
    gateway.findCapturedPayment.mockResolvedValueOnce(null);
    await expect(service.verifyFromClient('buyer', checkout)).rejects.toMatchObject({ code: 'PAYMENT_CAPTURE_PENDING' });
    expect(workflow.run).not.toHaveBeenCalled();
  });

  it.each([{ amountPaise: 890 }, { providerPaymentId: 'different' }])('requires the exact payment and total', async patch => {
    const { service, gateway, workflow } = fixture();
    gateway.findCapturedPayment.mockResolvedValueOnce({ ...capture, ...patch });
    await expect(service.verifyFromClient('buyer', checkout)).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
    expect(workflow.run).not.toHaveBeenCalled();
  });

  it('transitions only after confirmed capture', async () => {
    const { service, workflow, query } = fixture();
    await expect(service.verifyFromClient('buyer', checkout)).resolves.toEqual({ status: 'ACCEPTED' });
    expect(workflow.transition).toHaveBeenCalledWith(query, expect.objectContaining({ to: 'ACCEPTED' }));
    expect(query.set).toHaveBeenCalledWith({ status: 'captured', provider_payment_id: checkout.providerPaymentId, method: 'upi' });
  });

  it('returns a webhook-confirmed result without restarting capture', async () => {
    const { service, gateway, query, workflow } = fixture();
    query.executeTakeFirst.mockResolvedValueOnce({ ...payment, status: 'captured', provider_payment_id: checkout.providerPaymentId });
    await service.verifyFromClient('buyer', checkout);
    expect(gateway.findCapturedPayment).not.toHaveBeenCalled();
    expect(workflow.run).not.toHaveBeenCalled();
  });

  it('does not reopen or report success for a cancelled order that settles late', async () => {
    const { service, workflow, query, refunds } = fixture('CANCELLED');
    await expect(service.verifyFromClient('buyer', checkout)).rejects.toMatchObject({ code: 'ORDER_CLOSED' });
    expect(workflow.transition).not.toHaveBeenCalled();
    expect(refunds.refundPaymentFull).toHaveBeenCalledWith(query, payment.id, 'late_capture');
  });
});
