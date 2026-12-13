import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { DB, type Db } from '../../infra/database/database';
import type { DispatchStatus, OrderStatus } from '../../infra/database/db.types';
import { AnalyticsService } from '../../platform/analytics/analytics.service';
import { OutboxRegistry } from '../../platform/outbox/outbox.registry';

const ORDER_EVENT: Record<OrderStatus, string> = {
  PAYMENT_PENDING: 'order_created',
  PAYMENT_FAILED: 'order_payment_failed',
  PLACED: 'order_placed',
  ACCEPTED: 'order_accepted',
  READY: 'order_ready',
  PICKED_UP: 'order_picked_up',
  DELIVERED: 'order_delivered',
  REJECTED: 'order_rejected',
  CANCELLED: 'order_cancelled',
  UNDELIVERED: 'order_undelivered',
};

const DISPATCH_EVENT: Partial<Record<DispatchStatus, string>> = {
  SEARCHING: 'dispatch_searching',
  ASSIGNED: 'rider_assigned',
  AT_RESTAURANT: 'rider_at_restaurant',
  AT_DROP: 'rider_at_drop',
  FAILED: 'dispatch_failed',
};

const rupees = (paise: number | null | undefined) => (paise == null ? null : paise / 100);
const secondsBetween = (a: Date | null, b: Date | null) =>
  a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 1000) : null;

/**
 * Turns the order lifecycle (already on the transactional outbox) into analytics events, so
 * funnels, revenue, SLA timings and cancellation reasons are complete without any app changes.
 */
@Injectable()
export class BusinessEventsService implements OnModuleInit {
  constructor(
    private readonly registry: OutboxRegistry,
    private readonly analytics: AnalyticsService,
    @Inject(DB) private readonly db: Db,
  ) {}

  onModuleInit() {
    if (!this.analytics.enabled) return;
    this.registry.on('order.status_changed', (p) =>
      this.orderStatusChanged(
        p.orderId as string,
        p.from as OrderStatus,
        p.to as OrderStatus,
        p.actorType as string,
      ),
    );
    this.registry.on('order.dispatch_changed', (p) =>
      this.dispatchChanged(p.orderId as string, p.from as DispatchStatus, p.to as DispatchStatus),
    );
  }

  private async loadOrder(orderId: string) {
    return this.db
      .selectFrom('orders as o')
      .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
      .innerJoin('cities as c', 'c.id', 'o.city_id')
      .leftJoin('coupons as cp', 'cp.id', 'o.coupon_id')
      .select([
        'o.id',
        'o.short_code',
        'o.customer_id',
        'o.restaurant_id',
        'o.rider_id',
        'o.city_id',
        'o.zone_id',
        'o.status',
        'o.payment_method',
        'o.payment_status',
        'o.distance_m',
        'o.item_total_paise',
        'o.packaging_fee_paise',
        'o.delivery_fee_paise',
        'o.platform_fee_paise',
        'o.tax_paise',
        'o.discount_paise',
        'o.tip_paise',
        'o.total_paise',
        'o.prep_minutes',
        'o.cancel_reason',
        'o.cancelled_by',
        'o.created_at',
        'o.placed_at',
        'o.accepted_at',
        'o.ready_at',
        'o.picked_up_at',
        'o.delivered_at',
        'o.cancelled_at',
        'o.estimated_delivery_at',
        'r.name as restaurant_name',
        'c.name as city_name',
        'cp.code as coupon_code',
        sql<number>`(select coalesce(sum(oi.quantity), 0)::int from order_items oi where oi.order_id = o.id)`.as(
          'item_count',
        ),
        sql<number>`(select count(*)::int from orders prev
                     where prev.customer_id = o.customer_id and prev.status = 'DELIVERED' and prev.id <> o.id)`.as(
          'previous_delivered_orders',
        ),
      ])
      .where('o.id', '=', orderId)
      .executeTakeFirst();
  }

  private async orderStatusChanged(
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    actor: string,
  ) {
    const event = ORDER_EVENT[to];
    if (!event) return;
    const o = await this.loadOrder(orderId).catch(() => undefined);
    if (!o) return;
    const lateBySeconds =
      to === 'DELIVERED' ? secondsBetween(o.estimated_delivery_at, o.delivered_at) : null;
    await this.analytics.capture({
      event,
      userId: o.customer_id,
      subjectId: `order:${o.id}`,
      dedupeKey: `order:${o.id}:${to}`,
      properties: {
        order_id: o.id,
        order_code: o.short_code,
        from_status: from,
        to_status: to,
        actor_type: actor,
        restaurant_id: o.restaurant_id,
        restaurant_name: o.restaurant_name,
        rider_id: o.rider_id,
        city_id: o.city_id,
        city: o.city_name,
        zone_id: o.zone_id,
        payment_method: o.payment_method,
        payment_status: o.payment_status,
        coupon_code: o.coupon_code,
        item_count: o.item_count,
        distance_km: o.distance_m != null ? Math.round(o.distance_m / 100) / 10 : null,
        item_total: rupees(o.item_total_paise),
        delivery_fee: rupees(o.delivery_fee_paise),
        packaging_fee: rupees(o.packaging_fee_paise),
        platform_fee: rupees(o.platform_fee_paise),
        tax: rupees(o.tax_paise),
        discount: rupees(o.discount_paise),
        tip: rupees(o.tip_paise),
        order_total: rupees(o.total_paise),
        // PostHog revenue analytics reads `revenue` + `currency`, only on the event that earns it
        ...(to === 'DELIVERED' ? { revenue: rupees(o.total_paise), currency: 'INR' } : {}),
        is_first_order:
          to === 'PLACED' ||
          (to === 'ACCEPTED' && from === 'PAYMENT_PENDING') ||
          to === 'DELIVERED'
            ? o.previous_delivered_orders === 0
            : undefined,
        prep_minutes_quoted: o.prep_minutes,
        accept_seconds: secondsBetween(o.placed_at, o.accepted_at),
        prep_seconds: secondsBetween(o.accepted_at, o.ready_at),
        pickup_wait_seconds: secondsBetween(o.ready_at, o.picked_up_at),
        ride_seconds: secondsBetween(o.picked_up_at, o.delivered_at),
        total_delivery_seconds: secondsBetween(o.placed_at, o.delivered_at),
        late_by_seconds: lateBySeconds,
        cancel_reason: o.cancel_reason,
        cancelled_by: o.cancelled_by,
      },
    });
    if (to === 'DELIVERED') {
      await this.analytics.identify(o.customer_id, {
        last_order_at: o.delivered_at ? new Date(o.delivered_at).toISOString() : undefined,
        delivered_orders: o.previous_delivered_orders + 1,
        last_city: o.city_name,
      });
    }
  }

  private async dispatchChanged(orderId: string, from: DispatchStatus, to: DispatchStatus) {
    const event = DISPATCH_EVENT[to];
    if (!event) return;
    const o = await this.db
      .selectFrom('orders')
      .select(['id', 'rider_id', 'city_id', 'zone_id', 'restaurant_id', 'placed_at', 'ready_at'])
      .where('id', '=', orderId)
      .executeTakeFirst()
      .catch(() => undefined);
    if (!o) return;
    await this.analytics.capture({
      event,
      userId: to === 'SEARCHING' || to === 'FAILED' ? null : o.rider_id,
      subjectId: `order:${o.id}`,
      dedupeKey: `dispatch:${o.id}:${to}:${o.rider_id ?? '-'}`,
      properties: {
        order_id: o.id,
        from_status: from,
        to_status: to,
        rider_id: o.rider_id,
        restaurant_id: o.restaurant_id,
        city_id: o.city_id,
        zone_id: o.zone_id,
        seconds_since_placed: secondsBetween(o.placed_at, new Date()),
      },
    });
  }
}
