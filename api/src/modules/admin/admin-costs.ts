import { sql } from 'kysely';
import type { Db } from '../../infra/database/database';

export interface ReportWindow {
  start: Date;
  end: Date;
  city?: string;
}

const ordersIn = (w: ReportWindow) => sql`
  o.created_at >= ${w.start} and o.created_at < ${w.end}
  ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
`;

/**
 * Use the same order-created cohort as sales, NOT the day the worker posted a line.
 * A COD collection is a rider liability, not negative earnings. Count just the four
 * allocation lines written by computeSettlement, once per order, and reconcile them
 * before trusting the split. Missing / unbalanced orders remain visible as a coverage gap.
 * Negative platform allocations (a subsidised order) must retain their sign.
 */
export async function orderAllocations(db: Db, w: ReportWindow) {
  const {
    rows: [row],
  } = await sql<{
    settled: string;
    restaurants: string;
    riders: string;
    platform: string;
  }>`
    with allocations as (
      select o.id, o.total_paise, o.tax_paise,
        sum(l.amount_paise) filter (where l.account_type = 'restaurant') as restaurant,
        sum(l.amount_paise) filter (where l.account_type = 'rider') as rider,
        sum(l.amount_paise) filter (where l.account_type = 'platform') as platform,
        sum(l.amount_paise) filter (where l.account_type = 'tax') as tax
      from public.orders o
      join public.ledger_entries l on l.order_id = o.id
      where ${ordersIn(w)} and o.status = 'DELIVERED'
        and (l.account_type, l.entry_type) in (
          ('restaurant', 'restaurant_earning'), ('rider', 'rider_earning'),
          ('platform', 'platform_revenue'), ('tax', 'gst_collected')
        )
      group by o.id
      having count(*) = 4
    )
    select count(*) as settled,
      coalesce(sum(restaurant), 0) as restaurants,
      coalesce(sum(rider), 0) as riders,
      coalesce(sum(platform), 0) as platform
    from allocations
    where tax = tax_paise and restaurant + rider + platform + tax = total_paise
  `.execute(db);
  return {
    settled: Number(row.settled),
    restaurant: Number(row.restaurants),
    rider: Number(row.riders),
    platform: Number(row.platform),
  };
}

/**
 * Query separately: joining refund rows to ledger lines would multiply both totals.
 * A later refund follows its original order. A cancelled order did not contribute to
 * delivered sales, so its refund must never reduce that figure a second time.
 */
export async function orderRefunds(db: Db, w: ReportWindow) {
  const {
    rows: [row],
  } = await sql<{
    delivered: string;
    other: string;
    pending: string;
    failed: string;
  }>`
    select
      coalesce(sum(r.amount_paise) filter (where r.status = 'processed' and o.status = 'DELIVERED'), 0) as delivered,
      coalesce(sum(r.amount_paise) filter (where r.status = 'processed' and o.status <> 'DELIVERED'), 0) as other,
      coalesce(sum(r.amount_paise) filter (where r.status = 'pending'), 0) as pending,
      count(*) filter (where r.status = 'failed') as failed
    from public.orders o
    join public.refunds r on r.order_id = o.id
    where ${ordersIn(w)}
  `.execute(db);
  return {
    deliveredRefundPaise: Number(row.delivered),
    otherRefundPaise: Number(row.other),
    pendingRefundPaise: Number(row.pending),
    failedRefundCount: Number(row.failed),
  };
}
