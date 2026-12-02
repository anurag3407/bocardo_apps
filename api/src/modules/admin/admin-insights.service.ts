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

  async analytics(q: AnalyticsQueryDto): Promise<AnalyticsDto> {
    const days = q.days;
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const prevStart = new Date(start.getTime() - days * 86_400_000);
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
        ])
        .executeTakeFirstOrThrow();

    const [cur, prev, daily, hourly, top, dishes, reasons, customers, revenue] =
      await Promise.all([
        totalsSelect(start, end),
        totalsSelect(prevStart, start),
        base(start, end)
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
          .execute(),
        base(start, end)
          .select([
            sql<number>`extract(hour from o.created_at at time zone ${IST})::int`.as('hour'),
            sql<number>`count(*)`.as('n'),
          ])
          .groupBy(sql`1`)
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
        // first-ever order inside the window = new; more than one order inside it = repeat
        sql<{ new_customers: number; repeat_customers: number; active: number }>`
          with w as (
            select customer_id, count(*) as n
            from public.orders
            where created_at >= ${start} and created_at < ${end}
              and status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
              ${city ? sql`and city_id = ${city}` : sql``}
            group by customer_id
          )
          select
            count(*)::int as active,
            count(*) filter (where n > 1)::int as repeat_customers,
            count(*) filter (where not exists (
              select 1 from public.orders p
              where p.customer_id = w.customer_id and p.created_at < ${start}
                and p.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
            ))::int as new_customers
          from w
        `.execute(this.db),
        this.db
          .selectFrom('ledger_entries as l')
          .innerJoin('orders as o', 'o.id', 'l.order_id')
          .select(sql<number>`coalesce(sum(l.amount_paise), 0)`.as('revenue'))
          .where('l.account_type', '=', 'platform')
          .where('l.created_at', '>=', start)
          .where('l.created_at', '<', end)
          .$if(!!city, (b) => b.where('o.city_id', '=', city!))
          .executeTakeFirstOrThrow(),
      ]);

    const n = (v: unknown) => Number(v ?? 0);
    const curOrders = n(cur.orders);
    const curDelivered = n(cur.delivered);
    const prevDelivered = n(prev.delivered);
    const c = customers.rows[0] ?? { new_customers: 0, repeat_customers: 0, active: 0 };

    // fill gaps so charts get one bar per day
    const byDay = new Map(daily.map((d) => [d.day, d]));
    const series: AnalyticsDto['daily'] = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(end.getTime() - i * 86_400_000 + 5.5 * 3600_000)
        .toISOString()
        .slice(0, 10);
      const d = byDay.get(date);
      series.push({
        date,
        orders: n(d?.orders),
        delivered: n(d?.delivered),
        cancelled: n(d?.cancelled),
        gmvPaise: n(d?.gmv),
      });
    }
    const hours = Array.from({ length: 24 }, () => 0);
    for (const h of hourly) hours[n(h.hour)] = n(h.n);

    return {
      days,
      totals: {
        orders: curOrders,
        delivered: curDelivered,
        cancelled: n(cur.cancelled),
        gmvPaise: n(cur.gmv),
        aovPaise: curDelivered ? Math.round(n(cur.gmv) / curDelivered) : 0,
        discountPaise: n(cur.discount),
        platformRevenuePaise: n(revenue.revenue),
        cancellationRate: ratio(n(cur.cancelled), curOrders),
        avgDeliveryMinutes:
          cur.avg_minutes === null ? null : Math.round(Number(cur.avg_minutes) * 10) / 10,
        activeCustomers: n(c.active),
        newCustomers: n(c.new_customers),
        repeatCustomerRate: ratio(n(c.repeat_customers), n(c.active)),
        onlineShare: ratio(n(cur.online), curOrders),
      },
      previous: {
        orders: n(prev.orders),
        gmvPaise: n(prev.gmv),
        aovPaise: prevDelivered ? Math.round(n(prev.gmv) / prevDelivered) : 0,
        cancellationRate: ratio(n(prev.cancelled), n(prev.orders)),
      },
      daily: series,
      hourly: hours,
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
    };
  }
}
