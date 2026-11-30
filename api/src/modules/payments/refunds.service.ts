import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Selectable } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { DB, type Db, type Executor } from '../../infra/database/database';
import type { OrderStatus, Payment, RefundsTable } from '../../infra/database/db.types';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../infra/payments/payment-provider';
import { OutboxProcessor } from '../../platform/outbox/outbox.processor';
import { OutboxRegistry } from '../../platform/outbox/outbox.registry';
import { OutboxService } from '../../platform/outbox/outbox.service';

const AUTO_REFUND_ON: OrderStatus[] = ['CANCELLED', 'REJECTED', 'UNDELIVERED'];
const MAX_REFUND_ATTEMPTS = 8;
/** A worker that dies mid-provider-call stops blocking the row after this. */
const PROCESSING_STALE_MS = 10 * 60_000;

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
  async refundFullIfPaid(executor: Executor, orderId: string, reason: string) {
    const payments = await executor
      .selectFrom('payments')
      .selectAll()
      .where('order_id', '=', orderId)
      .where('status', 'in', ['captured', 'partially_refunded'])
      .execute();
    for (const payment of payments) await this.refundPaymentRemaining(executor, payment, reason);
  }

  /** Refund one specific captured payment in full (late capture, or one attempt of several). */
  async refundPaymentFull(executor: Executor, paymentId: string, reason: string) {
    const payment = await executor
      .selectFrom('payments')
      .selectAll()
      .where('id', '=', paymentId)
      .where('status', 'in', ['captured', 'partially_refunded'])
      .executeTakeFirst();
    if (payment) await this.refundPaymentRemaining(executor, payment, reason);
  }

  private async refundPaymentRemaining(executor: Executor, payment: Payment, reason: string) {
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
    executor: Executor,
    input: { orderId: string; paymentId?: string; amountPaise: number; reason: string },
  ) {
    // Two refund creators (auto + support) must not both spend the same balance.
    // Inside a transaction this lock covers the read/create/insert sequence.
    await sql`select pg_advisory_xact_lock(hashtext(${`refund:${input.paymentId ?? input.orderId}`}))`.execute(
      executor,
    );

    let paymentQ = executor.selectFrom('payments').selectAll().where('order_id', '=', input.orderId);
    if (input.paymentId) paymentQ = paymentQ.where('id', '=', input.paymentId);
    const payment = await paymentQ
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
    if (!claimed) return;
    if (!claimed.payment_id) {
      await this.releaseClaim(refundId, 'refund has no payment');
      return;
    }

    const payment = await this.db
      .selectFrom('payments')
      .selectAll()
      .where('id', '=', claimed.payment_id)
      .executeTakeFirstOrThrow();
    if (!payment.provider_payment_id) {
      await this.releaseClaim(refundId, `payment ${payment.id} has no provider payment id`);
      return;
    }

    try {
      const res = await this.provider.refund({
        providerPaymentId: payment.provider_payment_id,
        amountPaise: claimed.amount_paise,
        notes: { orderId: claimed.order_id, refundId: claimed.id, reason: claimed.reason },
      });
      await this.db.transaction().execute(async (tx) => {
        await this.settleRefund(tx, claimed, res.providerRefundId, payment.id);
      });
    } catch (err) {
      const message = (err as Error).message;
      const attempts = claimed.attempts + 1;
      const failed = attempts >= MAX_REFUND_ATTEMPTS;
      await this.db
        .updateTable('refunds')
        .set({
          attempts,
          last_error: message.slice(0, 1000),
          processing_started_at: null,
          ...(failed ? { status: 'failed' as const } : {}),
        })
        .where('id', '=', refundId)
        .execute();
      if (failed) {
        this.logger.error(`refund ${refundId} failed permanently: ${message}`);
        return;
      }
      throw err; // outbox retries with backoff
    }
  }

  private async releaseClaim(refundId: string, reason: string) {
    await this.db
      .updateTable('refunds')
      .set({ processing_started_at: null, last_error: reason.slice(0, 1000) })
      .where('id', '=', refundId)
      .execute();
  }

  /** Provider-confirmed money movement: refund row first, then payment/order totals. */
  private async settleRefund(
    tx: Executor,
    refund: Selectable<RefundsTable>,
    providerRefundId: string,
    paymentId: string,
  ) {
    await tx
      .updateTable('refunds')
      .set({
        status: 'processed',
        provider_refund_id: providerRefundId,
        attempts: sql`attempts + 1`,
        processing_started_at: null,
        last_error: null,
      })
      .where('id', '=', refund.id)
      .execute();
    const updated = await tx
      .updateTable('payments')
      .set({ refunded_paise: sql`refunded_paise + ${refund.amount_paise}` })
      .where('id', '=', paymentId)
      .returning(['refunded_paise', 'amount_paise'])
      .executeTakeFirstOrThrow();
    const status = updated.refunded_paise >= updated.amount_paise ? 'refunded' : 'partially_refunded';
    await tx.updateTable('payments').set({ status }).where('id', '=', paymentId).execute();
    await tx
      .updateTable('orders')
      .set({ payment_status: status })
      .where('id', '=', refund.order_id)
      .execute();
  }

  /** Provider-side confirmation/failure from webhooks. */
  async markFromWebhook(providerRefundId: string, status: 'processed' | 'failed') {
    const refund = await this.db
      .selectFrom('refunds')
      .selectAll()
      .where('provider_refund_id', '=', providerRefundId)
      .executeTakeFirst();
    if (!refund) {
      // Our own refund row is written only after a successful provider call; a
      // webhook arriving in that window must be retried, not ACKed.
      throw new Error(`refund ${providerRefundId} not found yet`);
    }
    if (refund.status === status) return;
    if (status === 'failed') {
      // Never downgrade a refund the provider already completed.
      if (refund.status === 'pending')
        await this.db.updateTable('refunds').set({ status: 'failed' }).where('id', '=', refund.id).execute();
      return;
    }
    if (refund.payment_id) {
      await this.db
        .transaction()
        .execute((tx) => this.settleRefund(tx, refund, providerRefundId, refund.payment_id!));
    }
  }
}
