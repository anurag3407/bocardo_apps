import { Inject, Injectable } from '@nestjs/common';
import { sql, type RawBuilder } from 'kysely';
import { DB, type Db } from '../../infra/database/database';
import type {
  CustomerAnalyticsDto,
  Insight,
  OpsAnalyticsDto,
  PartnerAnalyticsDto,
} from './admin-analytics.dto';
import type { AnalyticsQueryDto } from './admin.dto';

const IST = 'Asia/Kolkata';
const CACHE_MS = 60_000;
const COHORT_WEEKS = 8;

/** Minimum sample before a partner gets a flag, so one bad order never brands anyone. */
const MIN_ORDERS_FOR_FLAG = 10;
const MIN_RATINGS_FOR_FLAG = 5;

interface Window {
  start: Date;
  end: Date;
  city?: string;
  days: number;
}

const n = (v: unknown) => Number(v ?? 0);
const r1 = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 1000 : 0);
const ratioOrNull = (a: number, b: number) => (b > 0 ? ratio(a, b) : null);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** Minutes between two order timestamps; null when either is missing (percentiles skip nulls). */
const span = (from: string, to: string) =>
  sql.raw(`extract(epoch from (o.${to} - o.${from})) / 60`);
const p = (q: number, expr: RawBuilder<unknown>) =>
  sql<number | null>`percentile_cont(${sql.lit(q)}) within group (order by ${expr})`;

/**
 * IST midnight `daysBack` calendar days before `now`. Windows are whole IST days ending now
 * ("last 7 days" = today + the 6 before), so daily bars always sum to the period totals.
 */
export function istDayStart(now: Date, daysBack: number): Date {
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return new Date(Date.parse(`${today}T00:00:00+05:30`) - daysBack * 86_400_000);
}

/** IST calendar days of the window, oldest first, matching `to_char(... at time zone IST)`. */
function windowDays(w: Window): string[] {
  const out: string[] = [];
  for (let i = w.days - 1; i >= 0; i--) {
    out.push(
      new Date(w.end.getTime() - i * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10),
    );
  }
  return out;
}

const RANK: Record<Insight['tone'], number> = { bad: 0, warning: 1, good: 2, info: 3 };
const byTone = (a: Insight, b: Insight) => RANK[a.tone] - RANK[b.tone];

@Injectable()
export class AdminAnalyticsService {
  /** Per-process cache: the console polls; Postgres does not need to re-aggregate every minute. */
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(@Inject(DB) private readonly db: Db) {}

  private window(q: AnalyticsQueryDto): Window {
    const end = new Date();
    return {
      start: istDayStart(end, q.days - 1),
      end,
      city: q.cityId,
      days: q.days,
    };
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  /** Orders that count: created in the window, past payment, optionally in one city. */
  private scope(w: Window) {
    return sql`o.created_at >= ${w.start} and o.created_at < ${w.end}
      and o.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
      ${w.city ? sql`and o.city_id = ${w.city}` : sql``}`;
  }

  // ── Operations ───────────────────────────────────────────────────────────

  operations(q: AnalyticsQueryDto): Promise<OpsAnalyticsDto> {
    return this.cached(`ops:${q.cityId ?? ''}:${q.days}`, () =>
      this.loadOperations(this.window(q)),
    );
  }

  private async loadOperations(w: Window): Promise<OpsAnalyticsDto> {
    const scope = this.scope(w);
    const delivered = sql.raw(`o.status = 'DELIVERED'`);
    const onTime = sql.raw(`o.delivered_at <= o.estimated_delivery_at`);

    // PostgreSQL greatest(0, NULL) returns zero. Do not let unfinished orders
    // bias pickup times towards zero.
    const pickupWait = sql`case when o.picked_up_at is not null and o.ready_at is not null
      then greatest(0, extract(epoch from (o.picked_up_at - o.ready_at)) / 60) end`;
    const [stages, daily, offers, byActor, byStage, zones, distance] = await Promise.all([
      sql<Record<string, number | null>>`
        select
          count(*) filter (where o.placed_at is not null) as placed,
          count(*) filter (where o.accepted_at is not null) as accepted,
          count(*) filter (where o.ready_at is not null) as ready,
          count(*) filter (where o.picked_up_at is not null) as picked_up,
          count(*) filter (where ${delivered}) as delivered,
          ${p(0.5, span('placed_at', 'accepted_at'))} as accept_p50,
          ${p(0.9, span('placed_at', 'accepted_at'))} as accept_p90,
          ${p(0.5, span('accepted_at', 'ready_at'))} as prep_p50,
          ${p(0.9, span('accepted_at', 'ready_at'))} as prep_p90,
          ${p(0.5, pickupWait)} as wait_p50,
          ${p(0.9, pickupWait)} as wait_p90,
          ${p(0.5, span('picked_up_at', 'delivered_at'))} as ride_p50,
          ${p(0.9, span('picked_up_at', 'delivered_at'))} as ride_p90,
          ${p(0.5, span('placed_at', 'delivered_at'))} as total_p50,
          ${p(0.9, span('placed_at', 'delivered_at'))} as total_p90,
          count(*) filter (where ${delivered} and o.estimated_delivery_at is not null) as with_eta,
          count(*) filter (where ${delivered} and ${onTime}) as on_time,
          percentile_cont(0.9) within group (order by extract(epoch from (o.delivered_at - o.estimated_delivery_at)) / 60)
            filter (where ${delivered} and o.delivered_at > o.estimated_delivery_at) as late_p90,
          count(*) filter (where o.ready_at is not null and o.accepted_at is not null and o.prep_minutes is not null) as prep_known,
          count(*) filter (where o.ready_at is not null and o.prep_minutes is not null
            and o.ready_at - o.accepted_at > make_interval(mins => o.prep_minutes)) as prep_over,
          count(*) filter (where o.dispatch_status = 'FAILED') as dispatch_failed
        from public.orders o
        where ${scope}
      `.execute(this.db),
      sql<{
        day: string;
        p50: number | null;
        with_eta: number;
        on_time: number;
        orders: number;
        lost: number;
      }>`
        select
          to_char(o.created_at at time zone ${IST}, 'YYYY-MM-DD') as day,
          ${p(0.5, span('placed_at', 'delivered_at'))} as p50,
          count(*) filter (where ${delivered} and o.estimated_delivery_at is not null) as with_eta,
          count(*) filter (where ${delivered} and ${onTime}) as on_time,
          count(*) as orders,
          count(*) filter (where o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED')) as lost
        from public.orders o
        where ${scope}
        group by 1
      `.execute(this.db),
      sql<Record<string, number | null>>`
        with x as (
          select ro.order_id, ro.status, ro.created_at, ro.responded_at
          from public.rider_offers ro
          join public.orders o on o.id = ro.order_id
          where ${scope}
        ), per_order as (
          select order_id,
                 count(*) as offers,
                 bool_or(status = 'accepted') as assigned,
                 extract(epoch from (min(responded_at) filter (where status = 'accepted') - min(created_at))) / 60 as to_assign
          from x group by order_id
        )
        select
          (select count(*) from x) as offers,
          (select count(*) from x where status = 'accepted') as accepted,
          (select count(*) from x where status = 'rejected') as rejected,
          (select count(*) from x where status = 'expired') as expired,
          (select avg(offers) from per_order where assigned) as per_assigned,
          (select percentile_cont(0.5) within group (order by to_assign) from per_order where assigned) as to_assign_p50
      `.execute(this.db),
      sql<{ actor: string; n: number }>`
        select coalesce(o.cancelled_by::text, 'unknown') as actor, count(*) as n
        from public.orders o
        where ${scope} and o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED')
        group by 1 order by 2 desc
      `.execute(this.db),
      sql<{ stage: string; n: number }>`
        select case
                 when o.accepted_at is null then 'Before accept'
                 when o.ready_at is null then 'While preparing'
                 when o.picked_up_at is null then 'Waiting for pickup'
                 else 'On the way'
               end as stage,
               count(*) as n
        from public.orders o
        where ${scope} and o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED')
        group by 1
      `.execute(this.db),
      sql<{
        id: string;
        name: string;
        orders: number;
        delivered: number;
        lost: number;
        gmv: number;
        p50: number | null;
        with_eta: number;
        on_time: number;
      }>`
        select z.id, z.name,
               count(*) as orders,
               count(*) filter (where ${delivered}) as delivered,
               count(*) filter (where o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED')) as lost,
               coalesce(sum(o.total_paise) filter (where ${delivered}), 0) as gmv,
               ${p(0.5, span('placed_at', 'delivered_at'))} as p50,
               count(*) filter (where ${delivered} and o.estimated_delivery_at is not null) as with_eta,
               count(*) filter (where ${delivered} and ${onTime}) as on_time
        from public.orders o
        join public.zones z on z.id = o.zone_id
        where ${scope}
        group by z.id, z.name
        order by count(*) desc
        limit 25
      `.execute(this.db),
      sql<{
        bucket: number;
        orders: number;
        p50: number | null;
        with_eta: number;
        on_time: number;
      }>`
        select least(floor(o.distance_m / 2000.0), 4)::int as bucket,
               count(*) as orders,
               ${p(0.5, span('placed_at', 'delivered_at'))} as p50,
               count(*) filter (where ${delivered} and o.estimated_delivery_at is not null) as with_eta,
               count(*) filter (where ${delivered} and ${onTime}) as on_time
        from public.orders o
        where ${scope}
        group by 1 order by 1
      `.execute(this.db),
    ]);

    const s = stages.rows[0] ?? {};
    const o = offers.rows[0] ?? {};
    const byDay = new Map(daily.rows.map((d) => [d.day, d]));
    const offersN = n(o.offers);
    const acceptedOffers = n(o.accepted);
    const onTimeRate = ratio(n(s.on_time), n(s.with_eta));
    const prepOverrun = ratio(n(s.prep_over), n(s.prep_known));
    const distanceLabels = ['0–2 km', '2–4 km', '4–6 km', '6–8 km', '8+ km'];

    const zoneRows = zones.rows.map((z) => ({
      id: z.id,
      name: z.name,
      orders: n(z.orders),
      gmvPaise: n(z.gmv),
      aovPaise: n(z.delivered) ? Math.round(n(z.gmv) / n(z.delivered)) : 0,
      cancellationRate: ratio(n(z.lost), n(z.orders)),
      deliveredP50Minutes: r1(z.p50),
      onTimeRate: ratioOrNull(n(z.on_time), n(z.with_eta)),
    }));

    const result: OpsAnalyticsDto = {
      days: w.days,
      funnel: [
        { stage: 'PLACED', label: 'Placed', orders: n(s.placed) },
        { stage: 'ACCEPTED', label: 'Accepted', orders: n(s.accepted) },
        { stage: 'READY', label: 'Food ready', orders: n(s.ready) },
        { stage: 'PICKED_UP', label: 'Picked up', orders: n(s.picked_up) },
        { stage: 'DELIVERED', label: 'Delivered', orders: n(s.delivered) },
      ],
      stages: {
        accept: { p50: r1(s.accept_p50), p90: r1(s.accept_p90) },
        prep: { p50: r1(s.prep_p50), p90: r1(s.prep_p90) },
        pickupWait: { p50: r1(s.wait_p50), p90: r1(s.wait_p90) },
        ride: { p50: r1(s.ride_p50), p90: r1(s.ride_p90) },
        total: { p50: r1(s.total_p50), p90: r1(s.total_p90) },
      },
      sla: {
        deliveredWithEta: n(s.with_eta),
        onTimeRate,
        lateP90Minutes: r1(s.late_p90),
        prepOverrunRate: prepOverrun,
      },
      dispatch: {
        offers: offersN,
        accepted: acceptedOffers,
        rejected: n(o.rejected),
        expired: n(o.expired),
        acceptanceRate: ratio(acceptedOffers, offersN),
        offersPerAssignedOrder: r1(o.per_assigned),
        timeToAssignP50Minutes: r1(o.to_assign_p50),
        failedOrders: n(s.dispatch_failed),
      },
      daily: windowDays(w).map((date) => {
        const d = byDay.get(date);
        return {
          date,
          deliveredP50Minutes: r1(d?.p50),
          onTimeRate: d ? ratioOrNull(n(d.on_time), n(d.with_eta)) : null,
          cancellationRate: d ? ratioOrNull(n(d.lost), n(d.orders)) : null,
        };
      }),
      cancelledBy: byActor.rows.map((r) => ({ actor: r.actor, count: n(r.n) })),
      cancelledAtStage: [
        'Before accept',
        'While preparing',
        'Waiting for pickup',
        'On the way',
      ].map((stage) => ({ stage, count: n(byStage.rows.find((r) => r.stage === stage)?.n) })),
      zones: zoneRows,
      distance: distance.rows.map((d) => ({
        bucket: distanceLabels[n(d.bucket)] ?? `${n(d.bucket) * 2}+ km`,
        orders: n(d.orders),
        deliveredP50Minutes: r1(d.p50),
        onTimeRate: ratioOrNull(n(d.on_time), n(d.with_eta)),
      })),
      insights: [],
    };
    result.insights = this.opsInsights(result);
    return result;
  }

  private opsInsights(r: OpsAnalyticsDto): Insight[] {
    const out: Insight[] = [];
    const placed = r.funnel[0]?.orders ?? 0;
    if (r.sla.deliveredWithEta >= 20) {
      const tone = r.sla.onTimeRate >= 0.9 ? 'good' : r.sla.onTimeRate >= 0.75 ? 'warning' : 'bad';
      out.push({
        tone,
        title: `${pct(r.sla.onTimeRate)} of deliveries arrived on time`,
        detail:
          r.sla.lateP90Minutes !== null
            ? `9 in 10 late deliveries arrived within ${r.sla.lateP90Minutes} min of the promised time.`
            : 'Measured against the ETA shown at checkout.',
        href: null,
      });
    }
    const slowest = (
      [
        ['Restaurants accepting', r.stages.accept.p50],
        ['Kitchen prep', r.stages.prep.p50],
        ['Riders waiting at pickup', r.stages.pickupWait.p50],
        ['The ride', r.stages.ride.p50],
      ] as const
    )
      .filter(([, v]) => v !== null)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
    if (slowest && r.stages.total.p50 !== null) {
      out.push({
        tone: 'info',
        title: `${slowest[0]} is the longest step (${slowest[1]} min median)`,
        detail: `A typical order takes ${r.stages.total.p50} min from placed to delivered; 1 in 10 takes over ${r.stages.total.p90} min.`,
        href: null,
      });
    }
    if (r.sla.prepOverrunRate >= 0.25 && placed >= 20) {
      out.push({
        tone: 'warning',
        title: `${pct(r.sla.prepOverrunRate)} of orders overran the promised prep time`,
        detail: 'Kitchens are quoting optimistic prep times, so riders arrive early and wait.',
        href: '/analytics/partners',
      });
    }
    if (r.dispatch.offers >= 20 && r.dispatch.acceptanceRate < 0.6) {
      out.push({
        tone: 'bad',
        title: `Riders accept only ${pct(r.dispatch.acceptanceRate)} of offers`,
        detail: `${r.dispatch.expired} offers expired unanswered and ${r.dispatch.rejected} were declined. Check payouts per km and supply in busy zones.`,
        href: '/analytics/partners',
      });
    }
    if (r.dispatch.failedOrders > 0) {
      out.push({
        tone: r.dispatch.failedOrders >= 5 ? 'bad' : 'warning',
        title: `${r.dispatch.failedOrders} order${r.dispatch.failedOrders > 1 ? 's' : ''} found no rider`,
        detail: 'Dispatch gave up after every nearby rider declined or timed out.',
        href: '/orders?status=failed_dispatch',
      });
    }
    const worstZone = r.zones
      .filter((z) => z.orders >= 20 && z.onTimeRate !== null)
      .sort((a, b) => (a.onTimeRate ?? 1) - (b.onTimeRate ?? 1))[0];
    if (worstZone && (worstZone.onTimeRate ?? 1) < 0.8) {
      out.push({
        tone: 'warning',
        title: `${worstZone.name} is the slowest zone`,
        detail: `${pct(worstZone.onTimeRate ?? 0)} on time, ${worstZone.deliveredP50Minutes ?? '—'} min median delivery across ${worstZone.orders} orders.`,
        href: '/zones',
      });
    }
    const lostEarly = r.cancelledAtStage.find((s) => s.stage === 'Before accept')?.count ?? 0;
    const lost = r.cancelledAtStage.reduce((a, s) => a + s.count, 0);
    if (lost >= 10 && lostEarly / lost >= 0.5) {
      out.push({
        tone: 'warning',
        title: `${pct(lostEarly / lost)} of lost orders died before a restaurant accepted`,
        detail: 'Missed or rejected orders at the restaurant are the biggest leak in the pipeline.',
        href: '/analytics/partners',
      });
    }
    return out.sort(byTone).slice(0, 6);
  }

  // ── Partners ─────────────────────────────────────────────────────────────

  partners(q: AnalyticsQueryDto): Promise<PartnerAnalyticsDto> {
    return this.cached(`partners:${q.cityId ?? ''}:${q.days}`, () =>
      this.loadPartners(this.window(q)),
    );
  }

  private async loadPartners(w: Window): Promise<PartnerAnalyticsDto> {
    const scope = this.scope(w);
    const cityR = w.city ? sql`and r.city_id = ${w.city}` : sql``;

    const [
      restaurants,
      restRatings,
      restRevenue,
      riders,
      riderOffers,
      riderEarnings,
      riderRatings,
      dist,
      supply,
    ] = await Promise.all([
      sql<{
        id: string;
        name: string;
        city_name: string | null;
        orders: number;
        delivered: number;
        rejected: number;
        lost: number;
        accepted: number;
        gmv: number;
        accept_p50: number | null;
        prep_p50: number | null;
        prep_known: number;
        prep_over: number;
      }>`
          select r.id, r.name, c.name as city_name,
                 count(*) as orders,
                 count(*) filter (where o.status = 'DELIVERED') as delivered,
                 count(*) filter (where o.status = 'REJECTED') as rejected,
                 count(*) filter (where o.status in ('CANCELLED', 'REJECTED', 'UNDELIVERED')) as lost,
                 count(*) filter (where o.accepted_at is not null) as accepted,
                 coalesce(sum(o.total_paise) filter (where o.status = 'DELIVERED'), 0) as gmv,
                 percentile_cont(0.5) within group (order by extract(epoch from (o.accepted_at - o.placed_at))) as accept_p50,
                 ${p(0.5, span('accepted_at', 'ready_at'))} as prep_p50,
                 count(*) filter (where o.ready_at is not null and o.prep_minutes is not null) as prep_known,
                 count(*) filter (where o.ready_at is not null and o.prep_minutes is not null
                   and o.ready_at - o.accepted_at > make_interval(mins => o.prep_minutes)) as prep_over
          from public.orders o
          join public.restaurants r on r.id = o.restaurant_id
          left join public.cities c on c.id = r.city_id
          where ${scope}
          group by r.id, r.name, c.name
          order by count(*) desc
          limit 60
        `.execute(this.db),
      sql<{ id: string; avg: number; n: number }>`
          select rt.restaurant_id as id, avg(rt.restaurant_rating) as avg, count(*) as n
          from public.ratings rt
          join public.orders o on o.id = rt.order_id
          where rt.created_at >= ${w.start} and rt.created_at < ${w.end}
            ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
          group by 1
        `.execute(this.db),
      sql<{ id: string; revenue: number }>`
          select o.restaurant_id as id, coalesce(sum(l.amount_paise), 0) as revenue
          from public.ledger_entries l
          join public.orders o on o.id = l.order_id
          where ${scope} and o.status = 'DELIVERED'
            and l.account_type = 'platform' and l.entry_type = 'platform_revenue'
          group by 1
        `.execute(this.db),
      sql<{
        id: string;
        name: string | null;
        vehicle_type: string;
        deliveries: number;
        ride_p50: number | null;
        with_eta: number;
        on_time: number;
      }>`
          select rd.id, p.full_name as name, rd.vehicle_type::text as vehicle_type,
                 count(*) filter (where o.status = 'DELIVERED') as deliveries,
                 ${p(0.5, span('picked_up_at', 'delivered_at'))} as ride_p50,
                 count(*) filter (where o.status = 'DELIVERED' and o.estimated_delivery_at is not null) as with_eta,
                 count(*) filter (where o.status = 'DELIVERED' and o.delivered_at <= o.estimated_delivery_at) as on_time
          from public.orders o
          join public.riders rd on rd.id = o.rider_id
          join public.profiles p on p.id = rd.id
          where ${scope}
          group by rd.id, p.full_name, rd.vehicle_type
          order by 4 desc
          limit 60
        `.execute(this.db),
      sql<{ id: string; offers: number; accepted: number }>`
          select ro.rider_id as id, count(*) as offers, count(*) filter (where ro.status = 'accepted') as accepted
          from public.rider_offers ro
          join public.orders o on o.id = ro.order_id
          where ro.created_at >= ${w.start} and ro.created_at < ${w.end}
            ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
          group by 1
        `.execute(this.db),
      sql<{ id: string; earnings: number }>`
          select l.account_id as id, coalesce(sum(l.amount_paise), 0) as earnings
          from public.ledger_entries l
          join public.orders o on o.id = l.order_id
          where ${scope} and o.status = 'DELIVERED'
            and l.account_type = 'rider' and l.entry_type = 'rider_earning'
          group by 1
        `.execute(this.db),
      sql<{ id: string; avg: number; n: number }>`
          select rt.rider_id as id, avg(rt.rider_rating) as avg, count(*) as n
          from public.ratings rt
          join public.orders o on o.id = rt.order_id
          where rt.rider_id is not null and rt.rider_rating is not null
            and rt.created_at >= ${w.start} and rt.created_at < ${w.end}
            ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
          group by 1
        `.execute(this.db),
      sql<{ kind: string; stars: number; n: number }>`
          select 'restaurant' as kind, rt.restaurant_rating as stars, count(*) as n
          from public.ratings rt join public.orders o on o.id = rt.order_id
          where rt.created_at >= ${w.start} and rt.created_at < ${w.end}
            ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
          group by 2
          union all
          select 'rider', rt.rider_rating, count(*)
          from public.ratings rt join public.orders o on o.id = rt.order_id
          where rt.rider_rating is not null and rt.created_at >= ${w.start} and rt.created_at < ${w.end}
            ${w.city ? sql`and o.city_id = ${w.city}` : sql``}
          group by 2
        `.execute(this.db),
      sql<{
        live: number;
        with_orders: number;
        riders_approved: number;
        riders_active: number;
        deliveries: number;
      }>`
          select
            (select count(*) from public.restaurants r where r.status = 'active' ${cityR}) as live,
            (select count(distinct o.restaurant_id) from public.orders o where ${scope}) as with_orders,
            (select count(*) from public.riders r where r.kyc_status = 'approved' ${cityR}) as riders_approved,
            (select count(distinct o.rider_id) from public.orders o where ${scope} and o.status = 'DELIVERED') as riders_active,
            (select count(*) from public.orders o where ${scope} and o.status = 'DELIVERED' and o.rider_id is not null) as deliveries
        `.execute(this.db),
    ]);

    const ratingsBy = new Map(restRatings.rows.map((r) => [r.id, r]));
    const revenueBy = new Map(restRevenue.rows.map((r) => [r.id, n(r.revenue)]));
    const offersBy = new Map(riderOffers.rows.map((r) => [r.id, r]));
    const earningsBy = new Map(riderEarnings.rows.map((r) => [r.id, n(r.earnings)]));
    const riderRatingsBy = new Map(riderRatings.rows.map((r) => [r.id, r]));

    const restaurantRows = restaurants.rows.map((r) => {
      const orders = n(r.orders);
      const rating = ratingsBy.get(r.id);
      const acceptanceRate = ratio(n(r.accepted), orders);
      const prepOverrunRate = ratio(n(r.prep_over), n(r.prep_known));
      const ratingAvg = rating ? r1(rating.avg) : null;
      const flags: string[] = [];
      if (orders >= MIN_ORDERS_FOR_FLAG) {
        if (acceptanceRate < 0.85) flags.push('Low acceptance');
        if (ratio(n(r.lost), orders) > 0.15) flags.push('High cancellations');
        if (prepOverrunRate > 0.4) flags.push('Slow kitchen');
      }
      if (rating && n(rating.n) >= MIN_RATINGS_FOR_FLAG && (ratingAvg ?? 5) < 3.5)
        flags.push('Low rating');
      return {
        id: r.id,
        name: r.name,
        cityName: r.city_name,
        orders,
        delivered: n(r.delivered),
        gmvPaise: n(r.gmv),
        platformRevenuePaise: revenueBy.get(r.id) ?? 0,
        acceptanceRate,
        rejected: n(r.rejected),
        cancellationRate: ratio(n(r.lost), orders),
        acceptP50Seconds: r.accept_p50 === null ? null : Math.round(Number(r.accept_p50)),
        prepP50Minutes: r1(r.prep_p50),
        prepOverrunRate,
        rating: ratingAvg,
        ratings: n(rating?.n),
        flags,
      };
    });

    const riderRows = riders.rows.map((r) => {
      const off = offersBy.get(r.id);
      const rating = riderRatingsBy.get(r.id);
      const offerAcceptanceRate = off ? ratioOrNull(n(off.accepted), n(off.offers)) : null;
      const onTimeRate = ratioOrNull(n(r.on_time), n(r.with_eta));
      const ratingAvg = rating ? r1(rating.avg) : null;
      const flags: string[] = [];
      if (off && n(off.offers) >= MIN_ORDERS_FOR_FLAG && (offerAcceptanceRate ?? 1) < 0.5)
        flags.push('Declines offers');
      if (n(r.with_eta) >= MIN_ORDERS_FOR_FLAG && (onTimeRate ?? 1) < 0.7) flags.push('Often late');
      if (rating && n(rating.n) >= MIN_RATINGS_FOR_FLAG && (ratingAvg ?? 5) < 3.8)
        flags.push('Low rating');
      return {
        id: r.id,
        name: r.name ?? 'Unnamed rider',
        vehicleType: r.vehicle_type,
        deliveries: n(r.deliveries),
        earningsPaise: earningsBy.get(r.id) ?? 0,
        offers: n(off?.offers),
        offerAcceptanceRate,
        rideP50Minutes: r1(r.ride_p50),
        onTimeRate,
        rating: ratingAvg,
        ratings: n(rating?.n),
        flags,
      };
    });

    const distribution = { restaurant: [0, 0, 0, 0, 0], rider: [0, 0, 0, 0, 0] };
    for (const d of dist.rows) {
      const i = n(d.stars) - 1;
      if (i >= 0 && i < 5) distribution[d.kind === 'rider' ? 'rider' : 'restaurant'][i] = n(d.n);
    }
    const sp = supply.rows[0];
    const ridersActive = n(sp?.riders_active);

    const result: PartnerAnalyticsDto = {
      days: w.days,
      supply: {
        restaurantsLive: n(sp?.live),
        restaurantsWithOrders: n(sp?.with_orders),
        ridersApproved: n(sp?.riders_approved),
        ridersActive,
        deliveriesPerActiveRiderPerDay: ridersActive
          ? r1(n(sp?.deliveries) / ridersActive / w.days)
          : null,
      },
      restaurants: restaurantRows,
      riders: riderRows,
      ratingDistribution: distribution,
      insights: [],
    };
    result.insights = this.partnerInsights(result);
    return result;
  }

  private partnerInsights(r: PartnerAnalyticsDto): Insight[] {
    const out: Insight[] = [];
    const total = r.restaurants.reduce((a, x) => a + x.orders, 0);
    const top = r.restaurants[0];
    if (top && total >= 30 && top.orders / total >= 0.25) {
      out.push({
        tone: 'warning',
        title: `${top.name} brings ${pct(top.orders / total)} of orders among the listed restaurants`,
        detail: 'High dependence on one restaurant: an outage there hits the whole network.',
        href: null,
      });
    }
    const lowAccept = r.restaurants.filter((x) => x.flags.includes('Low acceptance'));
    if (lowAccept.length) {
      out.push({
        tone: 'bad',
        title: `${lowAccept.length} restaurant${lowAccept.length > 1 ? 's' : ''} accept fewer than 85% of orders`,
        detail: `${lowAccept
          .slice(0, 3)
          .map((x) => `${x.name} (${pct(x.acceptanceRate)})`)
          .join(', ')}.`,
        href: null,
      });
    }
    const slow = r.restaurants.filter((x) => x.flags.includes('Slow kitchen'));
    if (slow.length) {
      out.push({
        tone: 'warning',
        title: `${slow.length} kitchen${slow.length > 1 ? 's' : ''} regularly overrun their prep time`,
        detail: `${slow
          .slice(0, 3)
          .map((x) => x.name)
          .join(', ')}: ask them to quote realistic prep times.`,
        href: null,
      });
    }
    if (r.supply.restaurantsLive > 0) {
      const idle = r.supply.restaurantsLive - r.supply.restaurantsWithOrders;
      if (idle > 0 && idle / r.supply.restaurantsLive >= 0.3) {
        out.push({
          tone: 'info',
          title: `${idle} live restaurant${idle > 1 ? 's' : ''} got no orders this period`,
          detail: 'Candidates for a menu review, photos, or a launch offer.',
          href: '/restaurants',
        });
      }
    }
    if (r.supply.ridersApproved > 0) {
      const share = r.supply.ridersActive / r.supply.ridersApproved;
      out.push({
        tone: share < 0.4 ? 'warning' : 'info',
        title: `${r.supply.ridersActive} of ${r.supply.ridersApproved} approved riders delivered this period`,
        detail:
          r.supply.deliveriesPerActiveRiderPerDay !== null
            ? `Active riders average ${r.supply.deliveriesPerActiveRiderPerDay} deliveries a day.`
            : 'No deliveries yet.',
        href: '/riders',
      });
    }
    const topRider = [...r.riders].sort((a, b) => b.deliveries - a.deliveries)[0];
    if (topRider && topRider.deliveries > 0) {
      out.push({
        tone: 'good',
        title: `Top rider: ${topRider.name}`,
        detail: `${topRider.deliveries} deliveries, ${inr(topRider.earningsPaise)} earned${topRider.rating ? `, ★ ${topRider.rating}` : ''}.`,
        href: null,
      });
    }
    return out.sort(byTone).slice(0, 6);
  }

  // ── Customers ────────────────────────────────────────────────────────────

  customers(q: AnalyticsQueryDto): Promise<CustomerAnalyticsDto> {
    return this.cached(`customers:${q.cityId ?? ''}:${q.days}`, () =>
      this.loadCustomers(this.window(q)),
    );
  }

  private async loadCustomers(w: Window): Promise<CustomerAnalyticsDto> {
    const scope = this.scope(w);
    const cityO = w.city ? sql`and o.city_id = ${w.city}` : sql``;
    const valid = sql`o.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED') ${cityO}`;

    const [cohorts, daily, signupsDaily, frequency, lifetime, signups, coupons] = await Promise.all(
      [
        sql<{ cohort: string; wk: number; n: number }>`
        with o as (
          select o.customer_id, date_trunc('week', o.created_at at time zone ${IST}) as wk
          from public.orders o where ${valid}
        ), first as (
          select customer_id, min(wk) as cohort from o group by 1
        )
        select to_char(f.cohort, 'YYYY-MM-DD') as cohort,
               (extract(epoch from (o.wk - f.cohort)) / 604800)::int as wk,
               count(distinct o.customer_id) as n
        from first f join o using (customer_id)
        where f.cohort >= date_trunc('week', now() at time zone ${IST}) - make_interval(weeks => ${COHORT_WEEKS - 1})
        group by 1, 2
      `.execute(this.db),
        sql<{ day: string; new_c: number; returning_c: number }>`
        with first as (
          select o.customer_id, min(o.created_at) as first_at
          from public.orders o where ${valid} group by 1
        )
        select to_char(o.created_at at time zone ${IST}, 'YYYY-MM-DD') as day,
               count(distinct o.customer_id) filter (where f.first_at >= date_trunc('day', o.created_at at time zone ${IST}) at time zone ${IST}) as new_c,
               count(distinct o.customer_id) filter (where f.first_at < date_trunc('day', o.created_at at time zone ${IST}) at time zone ${IST}) as returning_c
        from public.orders o join first f using (customer_id)
        where ${scope}
        group by 1
      `.execute(this.db),
        sql<{ day: string; n: number }>`
        select to_char(p.created_at at time zone ${IST}, 'YYYY-MM-DD') as day, count(*) as n
        from public.profiles p
        where p.created_at >= ${w.start} and p.created_at < ${w.end}
          and 'customer' = any(p.roles) and p.deleted_at is null
        group by 1
      `.execute(this.db),
        sql<{ bucket: number; n: number }>`
        with c as (select o.customer_id, count(*) as k from public.orders o where ${scope} group by 1)
        select case when k = 1 then 0 when k = 2 then 1 when k <= 4 then 2 when k <= 9 then 3 else 4 end as bucket,
               count(*) as n
        from c group by 1 order by 1
      `.execute(this.db),
        sql<Record<string, number | null>>`
        with c as (
          select o.customer_id,
                 count(*) as orders,
                 sum(o.total_paise) as gmv,
                 (array_agg(o.delivered_at order by o.delivered_at))[1:2] as firsts
          from public.orders o
          where o.status = 'DELIVERED' ${cityO}
          group by 1
        )
        select count(*) as customers,
               count(*) filter (where orders >= 2) as repeaters,
               avg(orders) as orders_per,
               avg(gmv) as gmv_per,
               percentile_cont(0.5) within group (order by extract(epoch from (firsts[2] - firsts[1])) / 86400) as days_to_second
        from c
      `.execute(this.db),
        sql<{ total: number; ordered: number }>`
        select count(*) as total,
               count(*) filter (where exists (
                 select 1 from public.orders o
                 where o.customer_id = p.id and o.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
               )) as ordered
        from public.profiles p
        where p.created_at >= ${w.start} and p.created_at < ${w.end}
          and 'customer' = any(p.roles) and p.deleted_at is null
      `.execute(this.db),
        sql<{
          id: string;
          code: string;
          redemptions: number;
          discount: number;
          gmv: number;
          first_orders: number;
        }>`
        select c.id, c.code,
               count(*) as redemptions,
               coalesce(sum(o.discount_paise), 0) as discount,
               coalesce(sum(o.total_paise) filter (where o.status = 'DELIVERED'), 0) as gmv,
               count(*) filter (where not exists (
                 select 1 from public.orders e
                 where e.customer_id = o.customer_id and e.created_at < o.created_at
                   and e.status not in ('PAYMENT_PENDING', 'PAYMENT_FAILED')
               )) as first_orders
        from public.orders o
        join public.coupons c on c.id = o.coupon_id
        where ${scope}
        group by c.id, c.code
        order by count(*) desc
        limit 10
      `.execute(this.db),
      ],
    );

    // cohorts: one row per week (even empty ones), retention triangle up to "now"
    const thisWeek = (() => {
      const ist = new Date(Date.now() + 5.5 * 3_600_000);
      const dow = (ist.getUTCDay() + 6) % 7;
      ist.setUTCDate(ist.getUTCDate() - dow);
      return ist.toISOString().slice(0, 10);
    })();
    const cohortRows: CustomerAnalyticsDto['cohorts'] = [];
    for (let i = COHORT_WEEKS - 1; i >= 0; i--) {
      const week = new Date(Date.parse(`${thisWeek}T00:00:00Z`) - i * 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const cells = cohorts.rows.filter((c) => c.cohort === week);
      const size = n(cells.find((c) => n(c.wk) === 0)?.n);
      const retention: number[] = [];
      for (let k = 0; k <= i; k++) {
        retention.push(size ? ratio(n(cells.find((c) => n(c.wk) === k)?.n), size) : 0);
      }
      cohortRows.push({ week, customers: size, retention });
    }

    const dailyBy = new Map(daily.rows.map((d) => [d.day, d]));
    const signupsBy = new Map(signupsDaily.rows.map((d) => [d.day, n(d.n)]));
    const freqLabels = ['1 order', '2 orders', '3–4', '5–9', '10+'];
    const lt = lifetime.rows[0] ?? {};
    const su = signups.rows[0];

    const result: CustomerAnalyticsDto = {
      days: w.days,
      cohorts: cohortRows,
      daily: windowDays(w).map((date) => ({
        date,
        newCustomers: n(dailyBy.get(date)?.new_c),
        returningCustomers: n(dailyBy.get(date)?.returning_c),
        signups: signupsBy.get(date) ?? 0,
      })),
      frequency: freqLabels.map((bucket, i) => ({
        bucket,
        customers: n(frequency.rows.find((f) => n(f.bucket) === i)?.n),
      })),
      lifetime: {
        customers: n(lt.customers),
        repeatRate: ratio(n(lt.repeaters), n(lt.customers)),
        ordersPerCustomer: r1(lt.orders_per),
        gmvPerCustomerPaise: Math.round(n(lt.gmv_per)),
        daysToSecondOrderP50: r1(lt.days_to_second),
      },
      signups: {
        total: n(su?.total),
        ordered: n(su?.ordered),
        conversionRate: ratio(n(su?.ordered), n(su?.total)),
      },
      coupons: coupons.rows.map((c) => ({
        id: c.id,
        code: c.code,
        redemptions: n(c.redemptions),
        discountPaise: n(c.discount),
        gmvPaise: n(c.gmv),
        newCustomerShare: ratio(n(c.first_orders), n(c.redemptions)),
      })),
      insights: [],
    };
    result.insights = this.customerInsights(result);
    return result;
  }

  private customerInsights(r: CustomerAnalyticsDto): Insight[] {
    const out: Insight[] = [];
    const mature = r.cohorts.filter((c) => c.customers >= 10 && c.retention.length > 1);
    if (mature.length) {
      const w1 =
        mature.reduce((a, c) => a + c.retention[1] * c.customers, 0) /
        mature.reduce((a, c) => a + c.customers, 0);
      out.push({
        tone: w1 >= 0.3 ? 'good' : w1 >= 0.15 ? 'info' : 'warning',
        title: `${pct(w1)} of new customers order again the following week`,
        detail: 'Week-1 retention, averaged over recent cohorts with at least 10 customers.',
        href: null,
      });
    }
    if (r.lifetime.customers >= 20) {
      out.push({
        tone: r.lifetime.repeatRate >= 0.4 ? 'good' : 'info',
        title: `${pct(r.lifetime.repeatRate)} of customers have ordered more than once`,
        detail:
          r.lifetime.daysToSecondOrderP50 !== null
            ? `The second order typically comes ${r.lifetime.daysToSecondOrderP50} days after the first. A nudge before then helps.`
            : 'Second-order timing appears once more customers return.',
        href: null,
      });
    }
    if (r.signups.total >= 20) {
      out.push({
        tone: r.signups.conversionRate < 0.3 ? 'warning' : 'good',
        title: `${pct(r.signups.conversionRate)} of new sign-ups have placed an order`,
        detail:
          r.signups.conversionRate < 0.6
            ? `${r.signups.total - r.signups.ordered} people signed up this period without ordering. Try a first-order coupon.`
            : `${r.signups.ordered} of ${r.signups.total} people who signed up this period went on to order.`,
        href: '/coupons',
      });
    }
    const best = r.coupons
      .filter((c) => c.redemptions >= 5 && c.newCustomerShare >= 0.25)
      .sort((a, b) => b.newCustomerShare - a.newCustomerShare)[0];
    if (best) {
      out.push({
        tone: 'info',
        title: `${best.code} is the best acquisition coupon`,
        detail: `${pct(best.newCustomerShare)} of its ${best.redemptions} redemptions were first orders; ${inr(best.discountPaise)} discount given.`,
        href: '/coupons',
      });
    }
    const oneTimers = r.frequency[0]?.customers ?? 0;
    const all = r.frequency.reduce((a, f) => a + f.customers, 0);
    if (all >= 20 && oneTimers / all >= 0.7) {
      out.push({
        tone: 'warning',
        title: `${pct(oneTimers / all)} of this period's customers ordered only once`,
        detail: 'Most demand is one-off. Loyalty or reorder prompts are the lever.',
        href: null,
      });
    }
    return out.sort(byTone).slice(0, 6);
  }
}
