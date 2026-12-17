import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Selectable } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { DB, type Db, type Tx } from '../../infra/database/database';
import type { OrderStatus, Payment, RefundsTable } from '../../infra/database/db.types';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../infra/payments/payment-provider';
import { OutboxProcessor } from '../../platform/outbox/outbox.processor';
import { OutboxRegistry } from '../../platform/outbox/outbox.registry';
import { OutboxService } from '../../platform/outbox/outbox.service';

const AUTO_REFUND_ON: OrderStatus[] = ['CANCELLED', 'REJECTED', 'UNDELIVERED'];
const MAX_STATUS_CHECKS = 24;
/** A worker that dies mid-provider-call stops blocking the row after this. */
const PROCESSING_STALE_MS = 60_000;

/**
 * Refunds are rows first, money second: a `pending` refund is created inside the business
 * transaction and the provider call happens from the outbox with retries.
 */
@Injectable()
export class RefundsService implements OnModuleInit {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly registry: OutboxRegistry,
    private readonly outbox: OutboxService,
    private readonly processor: OutboxProcessor,
  ) {}

  onModuleInit() {
    this.registry.on('order.status_changed', async (p) => {
      if (!AUTO_REFUND_ON.includes(p.to as OrderStatus)) return;
      await this.db
        .transaction()
        .execute((tx) => this.refundFullIfPaid(tx, p.orderId as string, 'order_cancelled'));
      this.processor.poke();
    });
    this.registry.on('refund.process', (p) => this.process(p.refundId as string));
  }

  /** Idempotent: one full refund per payment/reason, across every captured attempt. */
  async refundFullIfPaid(executor: Tx, orderId: string, reason: string) {
    const payments = await executor
      .selectFrom('payments')
      .selectAll()
      .where('order_id', '=', orderId)
      .where('status', 'in', ['captured', 'partially_refunded'])
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const payment of payments) await this.refundPaymentRemaining(executor, payment, reason);
  }

  /** Refund one specific captured payment in full (late capture, or one attempt of several). */
  async refundPaymentFull(executor: Tx, paymentId: string, reason: string) {
    const payment = await executor
      .selectFrom('payments')
      .selectAll()
      .where('id', '=', paymentId)
      .forUpdate()
      .where('status', 'in', ['captured', 'partially_refunded'])
      .executeTakeFirst();
    if (payment) await this.refundPaymentRemaining(executor, payment, reason);
  }

  private async refundPaymentRemaining(executor: Tx, payment: Payment, reason: string) {
    const existing = await executor
      .selectFrom('refunds')
      .select('id')
      .where('payment_id', '=', payment.id)
      .where('reason', '=', reason)
      .where('status', 'in', ['pending', 'processed'])
      .executeTakeFirst();
    if (existing) return;

    const { pending } = await executor
      .selectFrom('refunds')
      .select((eb) =>
        eb.fn.coalesce(eb.fn.sum<number>('amount_paise'), sql<number>`0`).as('pending'),
      )
      .where('payment_id', '=', payment.id)
      .where('status', '=', 'pending')
      .executeTakeFirstOrThrow();
    const refundable = payment.amount_paise - payment.refunded_paise - Number(pending);
    if (refundable > 0)
      await this.create(executor, {
        orderId: payment.order_id,
        paymentId: payment.id,
        amountPaise: refundable,
        reason,
      });
  }

  /** Creates a pending refund against a captured online payment. */
  async create(
    executor: Tx,
    input: { orderId: string; paymentId?: string; amountPaise: number; reason: string },
  ) {
    // Every path locks the same *payment row*, even when support only knows
    // the order ID. The pending sum must be read after this lock is acquired.
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0)
      throw AppError.badRequest('INVALID_REFUND_AMOUNT', 'Enter a positive amount in paise');
    let paymentQ = executor.selectFrom('payments').selectAll().where('order_id', '=', input.orderId);
    if (input.paymentId) paymentQ = paymentQ.where('id', '=', input.paymentId);
    const payment = await paymentQ
      .orderBy('id')
      .limit(1)
      .forUpdate()
      .where('status', 'in', ['captured', 'partially_refunded'])
      .executeTakeFirst();
    if (!payment)
      throw AppError.unprocessable(
        'REFUND_NOT_POSSIBLE',
        'Only captured online payments can be refunded; settle COD refunds manually',
      );

    const { pending } = await executor
      .selectFrom('refunds')
      .select((eb) =>
        eb.fn.coalesce(eb.fn.sum<number>('amount_paise'), sql<number>`0`).as('pending'),
      )
      .where('payment_id', '=', payment.id)
      .where('status', '=', 'pending')
      .executeTakeFirstOrThrow();
    const refundable = payment.amount_paise - payment.refunded_paise - Number(pending);
    if (input.amountPaise > refundable) {
      throw AppError.unprocessable(
        'REFUND_EXCEEDS_PAYMENT',
        `At most ₹${refundable / 100} can be refunded`,
        { refundablePaise: refundable },
      );
    }
    const refund = await executor
      .insertInto('refunds')
      .values({
        order_id: input.orderId,
        payment_id: payment.id,
        amount_paise: input.amountPaise,
        reason: input.reason,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.outbox.enqueue(executor, 'refund.process', { refundId: refund.id });
    return refund.id;
  }

  async process(refundId: string) {
    const staleBefore = new Date(Date.now() - PROCESSING_STALE_MS);
    // Claim atomically; a retried outbox delivery or a second worker must not
    // call the provider twice for the same refund.
    const claimed = await this.db
      .updateTable('refunds')
      .set({ processing_started_at: new Date() })
      .where('id', '=', refundId)
      .where('status', '=', 'pending')
      .where((eb) =>
        eb.or([
          eb('processing_started_at', 'is', null),
          eb('processing_started_at', '<', staleBefore),
        ]),
      )
      .returningAll()
      .executeTakeFirst();
    if (!claimed) {
      // A previous worker may have stopped after claiming. Keep the outbox
      // delivery retryable until the lease expires instead of losing the job.
      const active = await this.db.selectFrom('refunds').select('status')
        .where('id', '=', refundId).executeTakeFirst();
      if (active?.status === 'pending') throw new Error('Refund is still being processed');
      return;
    }
    try {
      if (!claimed.payment_id) throw new Error('Missing payment');
      const payment = await this.db
        .selectFrom('payments')
        .select(['id', 'provider', 'provider_payment_id'])
        .where('id', '=', claimed.payment_id)
        .where('order_id', '=', claimed.order_id)
        .executeTakeFirstOrThrow();
      if (!payment.provider_payment_id || payment.provider !== this.provider.name)
        throw new Error('Payment provider does not match');

      const expected = {
        providerPaymentId: payment.provider_payment_id,
        amountPaise: claimed.amount_paise,
      };
      // Once the provider has acknowledged this refund, only query its state.
      // Before then, a retry reuses the same UUID and identical request body.
      const res = claimed.provider_refund_id
        ? await this.provider.checkRefund({ ...expected, providerRefundId: claimed.provider_refund_id })
        : await this.provider.refund({
            ...expected,
            idempotencyKey: claimed.id,
            notes: { orderId: claimed.order_id, refundId: claimed.id },
          });
      await this.db.transaction().execute(async (tx) => {
        if (res.status === 'processed') {
          await this.settleRefund(tx, claimed, res.providerRefundId, payment.id);
          return;
        }
        const needsReview = res.status === 'pending' && claimed.attempts + 1 >= MAX_STATUS_CHECKS;
        const updated = await tx.updateTable('refunds')
          .set({
            provider_refund_id: res.providerRefundId,
            processing_started_at: null,
            status: res.status,
            attempts: sql`attempts + 1`,
            last_error: needsReview ? 'Provider still pending; reconcile before retrying' :
              res.status === 'failed' ? 'Provider reported failed refund' : null,
          })
          .where('id', '=', refundId)
          .where('status', '=', 'pending')
          .where('processing_started_at', '=', claimed.processing_started_at)
          .returning('id')
          .executeTakeFirst();
        if (!updated) return;
        if (needsReview || res.status === 'failed') {
          this.logger.error('Refund requires manual reconciliation; check the refund queue');
        } else {
          await this.outbox.enqueue(tx, 'refund.process', { refundId }, Math.min(3600, 60 * 2 ** claimed.attempts));
        }
      });
    } catch {
      // No ACK is not proof of failure. Keep the balance reserved, including
      // after the outbox exhausts its retry budget, until reconciled.
      const message = 'Refund not confirmed. Reconcile before reissuing.';
      await this.db
        .updateTable('refunds')
        .set({ attempts: sql`attempts + 1`, last_error: message, processing_started_at: null })
        .where('id', '=', refundId)
        .where('status', '=', 'pending')
        .where('processing_started_at', '=', claimed.processing_started_at)
        .execute();
      throw new Error(message);
    }
  }

  /** A webhook and a worker can finish together. Credit the balance only once. */
  private async settleRefund(
    tx: Tx,
    refund: Selectable<RefundsTable>,
    providerRefundId: string,
    paymentId: string,
  ) {
    const settled = await tx
      .updateTable('refunds')
      .set({
        status: 'processed',
        provider_refund_id: providerRefundId,
        attempts: sql`attempts + 1`,
        processing_started_at: null,
        last_error: null,
      })
      .where('id', '=', refund.id)
      .where('status', '=', 'pending')
      .returning('id')
      .executeTakeFirst();
    if (!settled) return;
    const updated = await tx
      .updateTable('payments')
      .set({ refunded_paise: sql`refunded_paise + ${refund.amount_paise}` })
      .where('id', '=', paymentId)
      .where('order_id', '=', refund.order_id)
      .where(sql<boolean>`refunded_paise + ${refund.amount_paise} <= amount_paise`)
      .returning(['refunded_paise', 'amount_paise'])
      .executeTakeFirstOrThrow();
    const status = updated.refunded_paise === updated.amount_paise ? 'refunded' : 'partially_refunded';
    await tx.updateTable('payments').set({ status }).where('id', '=', paymentId).execute();
    await tx.updateTable('orders').set({ payment_status: status }).where('id', '=', refund.order_id).execute();
  }

  async markFromWebhook(
    providerRefundId: string,
    status: 'processed' | 'failed',
    providerPaymentId: string,
    amountPaise: number,
  ) {
    const refund = await this.db
      .selectFrom('refunds as r')
      .innerJoin('payments as p', 'p.id', 'r.payment_id')
      .selectAll('r')
      .where('r.provider_refund_id', '=', providerRefundId)
      .where('r.amount_paise', '=', amountPaise)
      .where('p.provider_payment_id', '=', providerPaymentId)
      .where('p.provider', '=', this.provider.name)
      .executeTakeFirst();
    // The provider may notify us before the HTTP response was committed.
    if (!refund?.payment_id) throw new Error('Refund confirmation not matched yet');
    if (refund.status === status || refund.status === 'processed') return;
    if (refund.status === 'failed') throw new Error('Conflicting refund state; reconciliation required');
    if (status === 'failed') {
      await this.db.updateTable('refunds')
        .set({ status: 'failed', processing_started_at: null, last_error: 'Provider reported failed refund' })
        .where('id', '=', refund.id)
        .where('status', '=', 'pending')
        .execute();
      return;
    }
    const paymentId = refund.payment_id;
    await this.db.transaction()
      .execute((tx) => this.settleRefund(tx, refund, providerRefundId, paymentId));
  }
}
