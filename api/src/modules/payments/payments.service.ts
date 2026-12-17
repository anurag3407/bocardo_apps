import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { DB, json, type Db } from '../../infra/database/database';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../infra/payments/payment-provider';
import { OutboxRegistry } from '../../platform/outbox/outbox.registry';
import { OrderReader } from '../orders/order-reader.service';
import { OrderWorkflow } from '../orders/order-workflow.service';
import { RefundsService } from './refunds.service';

@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly workflow: OrderWorkflow,
    private readonly reader: OrderReader,
    private readonly refunds: RefundsService,
    private readonly outbox: OutboxRegistry,
  ) {}

  onModuleInit() {
    // Reconciliation path: the expiry watchdog checked the gateway and found a
    // captured payment even though no webhook reached us.
    this.outbox.on('payment.capture', (payload) =>
      this.capture(
        payload.providerOrderId as string,
        payload.providerPaymentId as string,
        (payload.method as string | null | undefined) ?? null,
        payload.amountPaise as number,
      ),
    );
  }

  /** Called by the app right after checkout succeeds. The webhook may arrive first or later. */
  async verifyFromClient(
    userId: string,
    input: {
      orderId: string;
      providerOrderId: string;
      providerPaymentId: string;
      signature: string;
    },
  ) {
    const payment = await this.db
      .selectFrom('payments as p')
      .innerJoin('orders as o', 'o.id', 'p.order_id')
       .select(['p.id', 'p.provider', 'p.amount_paise', 'p.provider_payment_id', 'p.status', 'o.customer_id'])
      .where('p.provider_order_id', '=', input.providerOrderId)
      .where('p.order_id', '=', input.orderId)
      .executeTakeFirst();
    if (!payment || payment.customer_id !== userId || payment.provider !== this.provider.name)
      throw AppError.notFound('Payment');
    if (!this.provider.verifyPaymentSignature(input))
      throw AppError.badRequest('PAYMENT_SIGNATURE_INVALID', 'Payment could not be verified');

    // The SDK signature proves the two IDs belong together, not that funds were
    // captured. A signed webhook may already have settled this exact payment.
    if (payment.status === 'pending') {
      const captured = this.provider.name === 'mock'
        ? { providerPaymentId: input.providerPaymentId, method: null, amountPaise: payment.amount_paise }
        : await this.provider.findCapturedPayment(input.providerOrderId).catch(() => {
            throw new AppError(503, 'PAYMENT_CHECK_UNAVAILABLE', 'Payment check delayed. Do not pay again.');
          });
      if (!captured)
        throw AppError.conflict('PAYMENT_CAPTURE_PENDING', 'Awaiting bank confirmation. Do not pay again.');
      if (captured.providerPaymentId !== input.providerPaymentId || captured.amountPaise !== payment.amount_paise)
        throw AppError.conflict('PAYMENT_MISMATCH', 'Payment details do not match. Please contact support.');
      await this.capture(input.providerOrderId, captured.providerPaymentId, captured.method, captured.amountPaise);
    } else if (payment.provider_payment_id !== input.providerPaymentId) {
      throw AppError.conflict('PAYMENT_MISMATCH', 'Payment details do not match. Please contact support.');
    }
    const order = await this.reader.customerView(input.orderId, userId);
    if (['CANCELLED', 'PAYMENT_FAILED', 'REJECTED', 'UNDELIVERED'].includes(order.status))
      throw AppError.conflict('ORDER_CLOSED', 'This order is closed. Any late payment will be refunded.');
    return order;
  }

  /**
   * Idempotent capture. If the order already expired or was cancelled (late UPI capture),
   * the money is refunded automatically instead of reviving the order.
   */
  async capture(
    providerOrderId: string,
    providerPaymentId: string,
    method: string | null,
    capturedAmountPaise: number,
  ) {
    await this.workflow.run(async (tx) => {
      const payment = await tx
        .selectFrom('payments')
        .selectAll()
        .where('provider_order_id', '=', providerOrderId)
        .forUpdate()
        .executeTakeFirst();
      if (!payment) {
        // Throwing keeps the webhook retryable instead of silently consuming it.
        throw new Error('Capture for unknown gateway order');
      }
      if (payment.provider !== this.provider.name) throw new Error('Gateway provider mismatch');
      if (!Number.isSafeInteger(capturedAmountPaise) || capturedAmountPaise <= 0 || capturedAmountPaise !== payment.amount_paise)
        throw new Error('Gateway capture amount mismatch');
      if (payment.status !== 'pending') {
        if (payment.provider_payment_id !== providerPaymentId) throw new Error('Gateway payment ID mismatch');
        return;
      }
      const order = await this.workflow.lock(tx, payment.order_id);
      if (order.payment_method !== 'online' || order.total_paise !== capturedAmountPaise)
        throw new Error('Order payment terms mismatch');
      await tx
        .updateTable('payments')
        .set({ status: 'captured', provider_payment_id: providerPaymentId, method })
        .where('id', '=', payment.id)
        .execute();

      if (order.status === 'PAYMENT_PENDING') {
        const now = new Date();
        const elapsedMs = Math.max(0, now.getTime() - order.created_at.getTime());
        await this.workflow.transition(tx, {
          orderId: order.id,
          lockedOrder: order,
          to: 'ACCEPTED',
          actor: { type: 'system', id: null },
          patch: {
            payment_status: 'captured',
            placed_at: now,
            ...(order.estimated_delivery_at
              ? {
                  estimated_delivery_at: new Date(
                    order.estimated_delivery_at.getTime() + elapsedMs,
                  ),
                }
              : {}),
          },
          metadata: { providerPaymentId, autoAccepted: true },
        });
        return;
      }
      await tx
        .updateTable('orders')
        .set({ payment_status: 'captured' })
        .where('id', '=', order.id)
        .execute();
      await this.workflow.recordEvent(
        tx,
        order.id,
        'LATE_PAYMENT_CAPTURED',
        { type: 'system', id: null },
        { providerPaymentId, status: order.status },
      );
      // Refund the payment that was actually captured, not "the first" payment row.
      await this.refunds.refundPaymentFull(tx, payment.id, 'late_capture');
    });
  }

  async handleWebhook(rawBody: string, signature: string, eventId: string | undefined) {
    if (!this.provider.verifyWebhookSignature(rawBody, signature))
      throw AppError.unauthorized('Invalid webhook signature');

    let event: RazorpayWebhook;
    try {
      event = JSON.parse(rawBody) as RazorpayWebhook;
    } catch {
      throw AppError.badRequest('INVALID_WEBHOOK', 'Webhook body is not valid JSON');
    }

    // Providers retry and may deliver twice: process each event id once, but
    // only mark it processed *after* the side effect succeeded.
    const dedupeId =
      eventId ??
      `${event.event}:${event.payload?.payment?.entity?.id ?? event.payload?.refund?.entity?.id ?? event.created_at}`;
    const inserted = await this.db
      .insertInto('webhook_events')
      .values({ id: dedupeId, provider: this.provider.name, event_type: event.event })
      .onConflict((oc) => oc.column('id').doNothing())
      .returning('id')
      .executeTakeFirst();

    if (!inserted) {
      const existing = await this.db
        .selectFrom('webhook_events')
        .select(['processed_at'])
        .where('id', '=', dedupeId)
        .executeTakeFirst();
      if (existing?.processed_at) return;
      // A previous attempt failed. Retry it rather than ACKing the provider.
      await this.bumpWebhook(dedupeId, null);
    }

    try {
      await this.processWebhook(event);
      await this.db
        .updateTable('webhook_events')
        .set({ processed_at: new Date(), last_error: null })
        .where('id', '=', dedupeId)
        .execute();
    } catch (err) {
      await this.bumpWebhook(dedupeId, 'Payment event processing failed');
      throw err;
    }
  }

  private async bumpWebhook(id: string, error: string | null) {
    await this.db
      .updateTable('webhook_events')
      .set({
        attempts: sql`attempts + 1`,
        last_error: error?.slice(0, 1000) ?? null,
      })
      .where('id', '=', id)
      .execute()
      .catch(() => undefined);
  }

  private async processWebhook(event: RazorpayWebhook) {
    const payment = event.payload?.payment?.entity;
    const refund = event.payload?.refund?.entity;
    switch (event.event) {
      case 'payment.captured':
      case 'order.paid':
        if (!payment?.order_id || !payment.id || payment.currency !== 'INR' || payment.status !== 'captured' ||
            !Number.isSafeInteger(payment.amount) || payment.amount <= 0)
          throw AppError.badRequest('INVALID_WEBHOOK', 'Missing or invalid captured payment details');
        await this.capture(payment.order_id, payment.id, payment.method ?? null, payment.amount);
        break;
      case 'payment.failed':
        this.logger.log('Payment attempt failed');
        await this.db
          .insertInto('order_events')
          .columns(['order_id', 'event', 'actor_type', 'metadata'])
          .expression((eb) =>
            eb
              .selectFrom('payments')
              .select([
                'order_id',
                eb.val('PAYMENT_ATTEMPT_FAILED').as('event'),
                eb.val('system').as('actor_type'),
                eb.val(json({ reason: payment?.error_code ?? null })).as('metadata'),
              ])
              .where('provider_order_id', '=', payment?.order_id ?? ''),
          )
          .execute();
        break;
      case 'refund.processed':
      case 'refund.failed': {
        const status = event.event === 'refund.processed' ? 'processed' : 'failed';
        if (!refund?.id || !refund.payment_id || refund.currency !== 'INR' || refund.status !== status ||
            !Number.isSafeInteger(refund.amount) || refund.amount <= 0)
          throw AppError.badRequest('INVALID_WEBHOOK', 'Missing or invalid refund details');
        await this.refunds.markFromWebhook(refund.id, status, refund.payment_id, refund.amount);
        break;
      }
    }
  }
}

interface RazorpayWebhook {
  event: string;
  created_at: number;
  payload?: {
    payment?: {
      entity: {
        id: string;
        order_id: string;
        amount: number;
        method?: string;
        error_code?: string;
        currency: string;
        status: string;
      };
    };
    refund?: { entity: { id: string; payment_id: string; currency: string; status: string; amount: number } };
  };
}
