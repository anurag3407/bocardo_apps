import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { AuthUser } from '../../common/auth/auth-user';
import {
  ADMIN_ROLE_LIST,
  PERMISSIONS,
  permissionsOf,
  ROLE_INFO,
  type Permission,
} from '../../common/auth/permissions';
import { DB, type Db } from '../../infra/database/database';
import type { Insight } from './admin-analytics.dto';
import { istDayStart } from './admin-analytics.service';
import { orderAllocations, orderRefunds } from './admin-costs';
import type {
  AccessMatrixDto,
  AnalyticsDto,
  AnalyticsQueryDto,
  ApprovalsDto,
  ApprovalsQueryDto,
} from './admin.dto';

/** Review SLA shown in the inbox; applications older than this are flagged. */
const APPROVAL_SLA_HOURS = 24;
const RESTAURANT_DOCS = [
  'fssai_document_path',
  'pan_document_path',
  'gst_document_path',
  'bank_cheque_document_path',
] as const;
const RIDER_DOCS = [
  'license_front_path',
  'license_back_path',
  'rc_document_path',
  'aadhaar_front_path',
  'aadhaar_back_path',
  'pan_card_path',
  'bank_cheque_document_path',
] as const;

const IST = 'Asia/Kolkata';
/** Resubmission clears the rejection reason, so "sent back in" is a submit well after creation. */
const wasResubmitted = (created: Date, submitted: Date) =>
  submitted.getTime() - created.getTime() > 10 * 60_000;
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 1000 : 0);

@Injectable()
export class AdminInsightsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  access(user: AuthUser): AccessMatrixDto {
    return {
      me: { userId: user.id, role: user.adminRole, permissions: permissionsOf(user.adminRole) },
      roles: ADMIN_ROLE_LIST.map((key) => ({
        key,
        ...ROLE_INFO[key],
        permissions: permissionsOf(key),
      })),
      permissions: (Object.keys(PERMISSIONS) as Permission[]).map((key) => ({
        key,
        group: PERMISSIONS[key].group,
        description: PERMISSIONS[key].description,
      })),
    };
  }

  async approvals(q: ApprovalsQueryDto): Promise<ApprovalsDto> {
    const now = Date.now();
    const [restaurants, riders, tickets, payouts] = await Promise.all([
      q.kind === 'rider'
        ? Promise.resolve([])
        : this.db
            .selectFrom('restaurants as r')
            .leftJoin('cities as c', 'c.id', 'r.city_id')
            .select([
              'r.id',
              'r.name',
              'r.cuisines',
              'r.address_line',
              'r.phone',
              'r.owner_phone',
              'r.submitted_at',
              'r.updated_at',
              'r.created_at',
              'c.name as city_name',
              ...RESTAURANT_DOCS.map((d) => `r.${d}` as const),
            ])
            .where('r.status', '=', 'pending')
            .$if(!!q.cityId, (b) => b.where('r.city_id', '=', q.cityId!))
            .orderBy(sql`coalesce(r.submitted_at, r.updated_at)`)
            .limit(200)
            .execute(),
      q.kind === 'restaurant'
        ? Promise.resolve([])
        : this.db
            .selectFrom('riders as r')
            .innerJoin('profiles as p', 'p.id', 'r.id')
            .leftJoin('cities as c', 'c.id', 'r.city_id')
            .select([
              'r.id',
              'p.full_name',
              'p.phone',
              'r.vehicle_type',
              'r.vehicle_number',
              'r.submitted_at',
              'r.updated_at',
              'r.created_at',
              'c.name as city_name',
              ...RIDER_DOCS.map((d) => `r.${d}` as const),
            ])
            .where('r.kyc_status', '=', 'pending')
            .$if(!!q.cityId, (b) => b.where('r.city_id', '=', q.cityId!))
            .orderBy(sql`coalesce(r.submitted_at, r.updated_at)`)
            .limit(200)
            .execute(),
      this.db
        .selectFrom('support_tickets')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('status', 'in', ['open', 'in_progress'])
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('payouts')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('status', 'in', ['pending', 'processing'])
        .executeTakeFirstOrThrow(),
    ]);

    const minutesSince = (d: Date) => Math.max(0, Math.round((now - d.getTime()) / 60_000));
    const items: ApprovalsDto['items'] = [
      ...restaurants.map((r) => {
        const submitted = r.submitted_at ?? r.updated_at;
        return {
          kind: 'restaurant' as const,
          id: r.id,
          name: r.name,
          subtitle: [r.cuisines.slice(0, 3).join(', '), r.address_line].filter(Boolean).join(' · '),
          phone: r.owner_phone ?? r.phone,
          cityName: r.city_name,
          submittedAt: submitted.toISOString(),
          waitingMinutes: minutesSince(submitted),
          resubmitted: wasResubmitted(r.created_at, submitted),
          documentsUploaded: RESTAURANT_DOCS.filter((d) => !!r[d]).length,
          documentsExpected: RESTAURANT_DOCS.length,
        };
      }),
      ...riders.map((r) => {
        const submitted = r.submitted_at ?? r.updated_at;
        return {
          kind: 'rider' as const,
          id: r.id,
          name: r.full_name ?? 'Unnamed rider',
          subtitle: [r.vehicle_type, r.vehicle_number].filter(Boolean).join(' · '),
          phone: r.phone,
          cityName: r.city_name,
          submittedAt: submitted.toISOString(),
          waitingMinutes: minutesSince(submitted),
          resubmitted: wasResubmitted(r.created_at, submitted),
          documentsUploaded: RIDER_DOCS.filter((d) => !!r[d]).length,
          documentsExpected: RIDER_DOCS.length,
        };
      }),
    ].sort((a, b) => b.waitingMinutes - a.waitingMinutes);

    return {
      counts: {
        restaurants: restaurants.length,
        riders: riders.length,
        tickets: Number(tickets.n),
        payoutsPending: Number(payouts.n),
      },
      items,
      slaHours: APPROVAL_SLA_HOURS,
    };
  }

  // Same aggregate permissions for every reader. Coalesce concurrent requests, evict
  // failed requests immediately, and never reuse a report across an IST date change.
  private readonly reports = new Map<string, { until: number; report: Promise<AnalyticsDto> }>();

  analytics(q: AnalyticsQueryDto): Promise<AnalyticsDto> {
    const end = new Date();
    const key = `${q.cityId ?? 'all'}:${q.days}`;
    const hit = this.reports.get(key);
    if (hit && end.getTime() < hit.until) return hit.report;
    const until = Math.min(end.getTime() + 60_000, istDayStart(end, -1).getTime());
    const report = this.loadAnalytics(q, end).catch((error: unknown) => {
      if (this.reports.get(key)?.report === report) this.reports.delete(key);
      throw error;
    });
    this.reports.set(key, { until, report });
    if (this.reports.size > 100) this.reports.delete(this.reports.keys().next().value!);
    return report;
  }

  private async loadAnalytics(q: AnalyticsQueryDto, end: Date): Promise<AnalyticsDto> {
    const days = q.days;
    const start = istDayStart(end, days - 1);
    const prevStart = new Date(start.getTime() - days * 86_400_000);
    // like-for-like: the previous period stops at the same time of day, so a half-finished
    // today is compared with a half-finished day, not a full one
    const prevEnd = new Date(end.getTime() - days * 86_400_000);
    const city = q.cityId;

    const base = (from: Date, to: Date) =>
      this.db
        .selectFrom('orders as o')
        .where('o.created_at', '>=', from)
        .where('o.created_at', '<', to)
        .where('o.status', 'not in', ['PAYMENT_PENDING', 'PAYMENT_FAILED'])
        .$if(!!city, (b) => b.where('o.city_id', '=', city!));

    const totalsSelect = (from: Date, to: Date) =>
      base(from, to)
        .select([
          sql<number>`count(*)`.as('orders'),
          sql<number>`count(*) filter (where o.status = 'DELIVERED')`.as('delivered'),
          sql<number>`count(*) filter (where o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED'))`.as(
            'cancelled',
          ),
          sql<number>`coalesce(sum(o.total_paise) filter (where o.status = 'DELIVERED'), 0)`.as(
            'gmv',
          ),
          sql<number>`coalesce(sum(o.discount_paise) filter (where o.status = 'DELIVERED'), 0)`.as(
            'discount',
          ),
          sql<
            number | null
          >`avg(extract(epoch from (o.delivered_at - o.placed_at)) / 60) filter (where o.status = 'DELIVERED')`.as(
            'avg_minutes',
          ),
          sql<number>`count(distinct o.customer_id)`.as('customers'),
          sql<number>`count(*) filter (where o.payment_method = 'online')`.as('online'),
          sql<number>`count(*) filter (where o.payment_method = 'cod')`.as('cod'),
        ])
        .executeTakeFirstOrThrow();

    const dailySelect = (from: Date, to: Date) =>
      base(from, to)
        .select([
          sql<string>`to_char(date_trunc('day', o.created_at at time zone ${IST}), 'YYYY-MM-DD')`.as(
            'day',
          ),
          sql<number>`count(*)`.as('orders'),
          sql<number>`count(*) filter (where o.status = 'DELIVERED')`.as('delivered'),
          sql<number>`count(*) filter (where o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED'))`.as(
            'cancelled',
          ),
          sql<number>`coalesce(sum(o.total_paise) filter (where o.status = 'DELIVERED'), 0)`.as(
            'gmv',
          ),
        ])
        .groupBy(sql`1`)
        .orderBy(sql`1`)
        .execute();

    // first-ever order inside the window = new; more than one order inside it = repeat
    const customersSelect = (from: Date, to: Date) =>
      sql<{ new_customers: number; repeat_customers: number; active: number }>`
        with w as (
          select customer_id, count(*) as n
          from public.orders
          where created_at >= ${from} and created_at < ${to}
            and status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
            ${city ? sql`and city_id = ${city}` : sql``}
          group by customer_id
        )
        select
          count(*)::int as active,
          count(*) filter (where n > 1)::int as repeat_customers,
          count(*) filter (where not exists (
            select 1 from public.orders p
            where p.customer_id = w.customer_id and p.created_at < ${from}
              and p.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
          ))::int as new_customers
        from w
      `.execute(this.db);

    const [
      cur,
      prev,
      daily,
      prevDaily,
      weekHour,
      top,
      dishes,
      reasons,
      customers,
      prevCustomers,
      ledger,
      prevLedger,
      refunds,
      breakdown,
      failed,
    ] = await Promise.all([
      totalsSelect(start, end),
      totalsSelect(prevStart, prevEnd),
      dailySelect(start, end),
      dailySelect(prevStart, prevEnd),
      base(start, end)
        .select([
          sql<number>`(extract(isodow from o.created_at at time zone ${IST})::int - 1)`.as('dow'),
          sql<number>`extract(hour from o.created_at at time zone ${IST})::int`.as('hour'),
          sql<number>`count(*)`.as('n'),
        ])
        .groupBy([sql`1`, sql`2`])
        .execute(),
      base(start, end)
        .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
        .select([
          'r.id',
          'r.name',
          'r.rating_avg',
          sql<number>`count(*)`.as('orders'),
          sql<number>`coalesce(sum(o.total_paise) filter (where o.status = 'DELIVERED'), 0)`.as(
            'gmv',
          ),
        ])
        .groupBy(['r.id', 'r.name', 'r.rating_avg'])
        .orderBy(sql`count(*)`, 'desc')
        .limit(10)
        .execute(),
      base(start, end)
        .innerJoin('order_items as i', 'i.order_id', 'o.id')
        .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
        .select(['i.name', 'r.name as restaurant_name', sql<number>`sum(i.quantity)`.as('qty')])
        .where('o.status', '=', 'DELIVERED')
        .groupBy(['i.name', 'r.name'])
        .orderBy(sql`sum(i.quantity)`, 'desc')
        .limit(10)
        .execute(),
      base(start, end)
        .select([
          sql<string>`coalesce(nullif(trim(o.cancel_reason), ''), 'Unspecified')`.as('reason'),
          sql<number>`count(*)`.as('n'),
        ])
        .where('o.status', 'in', ['CANCELLED', 'REJECTED', 'UNDELIVERED'])
        .groupBy(sql`1`)
        .orderBy(sql`count(*)`, 'desc')
        .limit(8)
        .execute(),
      customersSelect(start, end),
      customersSelect(prevStart, prevEnd),
      orderAllocations(this.db, { start, end, city }),
      orderAllocations(this.db, { start: prevStart, end: prevEnd, city }),
      orderRefunds(this.db, { start, end, city }),
      base(start, end)
        .where('o.status', '=', 'DELIVERED')
        .select([
          sql<number>`coalesce(sum(o.item_total_paise), 0)`.as('items'),
          sql<number>`coalesce(sum(o.delivery_fee_paise), 0)`.as('delivery'),
          sql<number>`coalesce(sum(o.platform_fee_paise), 0)`.as('platform'),
          sql<number>`coalesce(sum(o.packaging_fee_paise), 0)`.as('packaging'),
          sql<number>`coalesce(sum(o.tax_paise), 0)`.as('tax'),
          sql<number>`coalesce(sum(o.tip_paise), 0)`.as('tip'),
          sql<number>`coalesce(sum(o.discount_paise), 0)`.as('discount'),
        ])
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('orders as o')
        .select(sql<number>`count(*)`.as('n'))
        .where('o.created_at', '>=', start)
        .where('o.created_at', '<', end)
        .where('o.status', '=', 'PAYMENT_FAILED')
        .$if(!!city, (b) => b.where('o.city_id', '=', city!))
        .executeTakeFirstOrThrow(),
    ]);

    const n = (v: unknown) => Number(v ?? 0);
    const minutes = (v: unknown) =>
      v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;
    const curOrders = n(cur.orders);
    const curDelivered = n(cur.delivered);
    const prevDelivered = n(prev.delivered);
    const c = customers.rows[0] ?? { new_customers: 0, repeat_customers: 0, active: 0 };
    const pc = prevCustomers.rows[0] ?? { new_customers: 0, repeat_customers: 0, active: 0 };

    // fill gaps so charts get one bar per day; the previous period aligns index-for-index
    const byDay = new Map(daily.map((d) => [d.day, d]));
    const prevByDay = new Map(prevDaily.map((d) => [d.day, d]));
    const istDate = (t: number) => new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
    const series: AnalyticsDto['daily'] = [];
    const prevSeries: AnalyticsDto['previousDaily'] = [];
    for (let i = days - 1; i >= 0; i--) {
      const t = end.getTime() - i * 86_400_000;
      const d = byDay.get(istDate(t));
      series.push({
        date: istDate(t),
        orders: n(d?.orders),
        delivered: n(d?.delivered),
        cancelled: n(d?.cancelled),
        gmvPaise: n(d?.gmv),
      });
      const pd = prevByDay.get(istDate(t - days * 86_400_000));
      prevSeries.push({ orders: n(pd?.orders), gmvPaise: n(pd?.gmv) });
    }
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    for (const h of weekHour) {
      const dow = n(h.dow);
      if (dow >= 0 && dow < 7) grid[dow][n(h.hour)] = n(h.n);
    }
    const hours = Array.from({ length: 24 }, (_, h) => grid.reduce((a, row) => a + row[h], 0));

    const result: AnalyticsDto = {
      days,
      totals: {
        orders: curOrders,
        delivered: curDelivered,
        cancelled: n(cur.cancelled),
        gmvPaise: n(cur.gmv),
        aovPaise: curDelivered ? Math.round(n(cur.gmv) / curDelivered) : 0,
        discountPaise: n(cur.discount),
        platformRevenuePaise: ledger.platform,
        cancellationRate: ratio(n(cur.cancelled), curOrders),
        avgDeliveryMinutes: minutes(cur.avg_minutes),
        activeCustomers: n(c.active),
        newCustomers: n(c.new_customers),
        repeatCustomerRate: ratio(n(c.repeat_customers), n(c.active)),
        onlineShare: ratio(n(cur.online), curOrders),
      },
      previous: {
        orders: n(prev.orders),
        delivered: prevDelivered,
        gmvPaise: n(prev.gmv),
        aovPaise: prevDelivered ? Math.round(n(prev.gmv) / prevDelivered) : 0,
        cancellationRate: ratio(n(prev.cancelled), n(prev.orders)),
        platformRevenuePaise: prevLedger.platform,
        discountPaise: n(prev.discount),
        avgDeliveryMinutes: minutes(prev.avg_minutes),
        activeCustomers: n(pc.active),
        newCustomers: n(pc.new_customers),
        repeatCustomerRate: ratio(n(pc.repeat_customers), n(pc.active)),
      },
      daily: series,
      previousDaily: prevSeries,
      hourly: hours,
      weekHour: grid,
      paymentMix: { online: n(cur.online), cod: n(cur.cod), paymentFailed: n(failed.n) },
      asOf: end.toISOString(),
      costs: {
        settledDeliveries: ledger.settled,
        previousSettledDeliveries: prevLedger.settled,
        ...refunds,
      },
      revenue: {
        itemTotalPaise: n(breakdown.items),
        deliveryFeePaise: n(breakdown.delivery),
        platformFeePaise: n(breakdown.platform),
        packagingFeePaise: n(breakdown.packaging),
        taxPaise: n(breakdown.tax),
        tipPaise: n(breakdown.tip),
        discountPaise: n(breakdown.discount),
        restaurantEarningsPaise: ledger.restaurant,
        riderEarningsPaise: ledger.rider,
        platformEarningsPaise: ledger.platform,
      },
      topRestaurants: top.map((r) => ({
        id: r.id,
        name: r.name,
        orders: n(r.orders),
        gmvPaise: n(r.gmv),
        ratingAvg: Math.round(Number(r.rating_avg) * 10) / 10,
      })),
      topDishes: dishes.map((d) => ({
        name: d.name,
        restaurantName: d.restaurant_name,
        quantity: n(d.qty),
      })),
      cancellationReasons: reasons.map((r) => ({ reason: r.reason, count: n(r.n) })),
      insights: [],
    };
    result.insights = growthInsights(result);
    return result;
  }
}

const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hourLabel = (h: number) => {
  const f = (x: number) => `${x % 12 || 12}${x < 12 || x === 24 ? 'am' : 'pm'}`;
  return `${f(h)}–${f(h + 1)}`;
};
const change = (cur: number, prev: number) => (prev > 0 ? (cur - prev) / prev : null);
const pctText = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;

/** Plain-language callouts for the growth dashboard, worst news first. */
export function growthInsights(a: AnalyticsDto): Insight[] {
  const out: Insight[] = [];
  const period = `the previous ${a.days} days`;

  const orders = change(a.totals.orders, a.previous.orders);
  if (orders !== null && Math.abs(orders) >= 0.05) {
    out.push({
      tone: orders > 0 ? 'good' : 'bad',
      title: `Orders ${orders > 0 ? 'up' : 'down'} ${pctText(orders)} vs ${period}`,
      detail: `${a.totals.orders.toLocaleString('en-IN')} orders against ${a.previous.orders.toLocaleString('en-IN')}.`,
      href: null,
    });
  }
  const aov = change(a.totals.aovPaise, a.previous.aovPaise);
  if (a.totals.delivered && aov !== null && Math.abs(aov) >= 0.08) {
    out.push({
      tone: aov > 0 ? 'good' : 'warning',
      title: `Average basket ${aov > 0 ? 'grew' : 'shrank'} ${pctText(aov)}`,
      detail: `₹${Math.round(a.totals.aovPaise / 100)} per delivered order, from ₹${Math.round(a.previous.aovPaise / 100)}.`,
      href: null,
    });
  }
  if (a.totals.orders >= 20 && a.totals.cancellationRate > 0.08) {
    const top = a.cancellationReasons[0];
    out.push({
      tone: a.totals.cancellationRate > 0.15 ? 'bad' : 'warning',
      title: `${pctText(a.totals.cancellationRate)} of orders were lost`,
      detail: top
        ? `Top reason: “${top.reason}” (${top.count}).`
        : 'Cancelled, rejected or undelivered.',
      href: '/analytics/operations',
    });
  }
  if (a.totals.avgDeliveryMinutes !== null && a.previous.avgDeliveryMinutes !== null) {
    const diff = a.totals.avgDeliveryMinutes - a.previous.avgDeliveryMinutes;
    if (Math.abs(diff) >= 2) {
      out.push({
        tone: diff > 0 ? 'warning' : 'good',
        title: `Deliveries ${diff > 0 ? 'slowed' : 'sped up'} by ${Math.abs(Math.round(diff * 10) / 10)} min`,
        detail: `Average ${a.totals.avgDeliveryMinutes} min from placed to delivered.`,
        href: '/analytics/operations',
      });
    }
  }
  const beforeDiscounts = a.totals.gmvPaise + a.totals.discountPaise;
  if (beforeDiscounts > 0 && a.totals.discountPaise / beforeDiscounts > 0.15) {
    out.push({
      tone: 'warning',
      title: `Discounts are ${pctText(a.totals.discountPaise / beforeDiscounts)} of the original bill`,
      detail:
        'Compare coupon use with delivered sales. Some discounts may be funded by restaurants.',
      href: '/analytics/customers',
    });
  }
  const attempts = a.paymentMix.online + a.paymentMix.paymentFailed;
  if (attempts >= 20 && a.paymentMix.paymentFailed / attempts > 0.1) {
    out.push({
      tone: 'bad',
      title: `${pctText(a.paymentMix.paymentFailed / attempts)} of online checkouts failed to pay`,
      detail: `${a.paymentMix.paymentFailed} abandoned or failed payments. Check the gateway in App health.`,
      href: '/health',
    });
  }
  let peak = { dow: 0, hour: 0, n: 0 };
  a.weekHour.forEach((row, dow) =>
    row.forEach((v, hour) => {
      if (v > peak.n) peak = { dow, hour, n: v };
    }),
  );
  if (peak.n >= 5) {
    out.push({
      tone: 'info',
      title: `Busiest slot: ${DOW[peak.dow]} ${hourLabel(peak.hour)}`,
      detail: `${peak.n} orders in that hour across the period. Make sure riders are online.`,
      href: null,
    });
  }
  const newC = change(a.totals.newCustomers, a.previous.newCustomers);
  if (newC !== null && Math.abs(newC) >= 0.1) {
    out.push({
      tone: newC > 0 ? 'good' : 'warning',
      title: `${newC > 0 ? 'More' : 'Fewer'} first-time customers (${newC > 0 ? '+' : '−'}${pctText(newC)})`,
      detail: `${a.totals.newCustomers} people placed their first order.`,
      href: '/analytics/customers',
    });
  }
  const topDish = a.topDishes[0];
  if (topDish) {
    out.push({
      tone: 'info',
      title: `Most ordered dish: ${topDish.name}`,
      detail: `${topDish.quantity} sold by ${topDish.restaurantName}.`,
      href: null,
    });
  }
  const rank = { bad: 0, warning: 1, good: 2, info: 3 } as const;
  return out.sort((x, y) => rank[x.tone] - rank[y.tone]).slice(0, 6);
}
