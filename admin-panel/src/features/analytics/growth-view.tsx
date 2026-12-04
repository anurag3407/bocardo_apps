'use client';

import clsx from 'clsx';
import { Ban, Clock, IndianRupee, Percent, ShoppingBag, Sparkles, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Card, ErrorNote } from '@/components/ui';
import { ChartSkeleton, Delta, Heatmap, KpiSkeleton, KpiTile, LineChart, RankBars, SegmentedBar } from '@/components/ui/charts';
import { useAdminInsightsAnalytics } from '@/core/api/generated/admin/admin';
import type { AnalyticsDto } from '@/core/api/generated/model';
import { compactNumber, compactRupees, formatPaise, mins, pct, shortDate, weekdayDate } from '@/lib/format';
import { InsightList, SectionTitle, useAnalyticsScope } from './scope';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 24 }, (_, h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`));

export function GrowthView() {
  const { params } = useAnalyticsScope();
  const q = useAdminInsightsAnalytics(params, { query: { staleTime: 60_000, placeholderData: (prev) => prev } });
  const a = q.data;

  return (
    <div className={clsx('flex flex-col gap-8 transition-opacity', q.isFetching && a && 'opacity-70')}>
      <ErrorNote error={q.error} />
      <Kpis a={a} />
      <InsightList insights={a?.insights} loading={q.isLoading} />
      {a ? (
        <>
          <Trend a={a} />
          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="When people order" className="xl:col-span-2" actions={<span className="text-xs text-muted">IST, orders per hour slot</span>}>
              <Heatmap
                ariaLabel="Orders by weekday and hour"
                rows={DOW}
                cols={HOURS}
                values={a.weekHour}
                colLabelEvery={3}
                cellTip={(r, c) => (
                  <>
                    <span className="block font-semibold text-text">
                      {DOW[r]} · {HOURS[c]}–{HOURS[(c + 1) % 24]}
                    </span>
                    <span className="block tabular-nums text-muted">{a.weekHour[r][c]} orders</span>
                  </>
                )}
              />
            </Card>
            <Card title="How customers pay">
              <SegmentedBar
                ariaLabel="Payment method mix"
                parts={[
                  { label: 'Online', value: a.paymentMix.online, color: 'viz-1' },
                  { label: 'Cash on delivery', value: a.paymentMix.cod, color: 'viz-2' },
                ]}
              />
              <div className="mt-5 border-t border-border pt-4">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-muted">Online checkouts that failed</span>
                  <span className="font-bold tabular-nums">{a.paymentMix.paymentFailed}</span>
                </div>
                <div className="mt-1 text-xs text-subtle">
                  {pct(a.paymentMix.paymentFailed / Math.max(1, a.paymentMix.online + a.paymentMix.paymentFailed))} of online attempts. These never became orders and are excluded everywhere else.
                </div>
              </div>
            </Card>
          </div>
          <Money a={a} />
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Top restaurants">
              <RankBars rows={a.topRestaurants.map((r) => ({ label: r.name, sub: `${compactRupees(r.gmvPaise)} GMV · ★ ${r.ratingAvg || '—'}`, value: r.orders }))} />
            </Card>
            <Card title="Top dishes">
              <RankBars rows={a.topDishes.map((d) => ({ label: d.name, sub: d.restaurantName, value: d.quantity }))} />
            </Card>
            <Card title="Why orders were lost">
              <RankBars rows={a.cancellationReasons.map((r) => ({ label: r.reason, value: r.count }))} empty="No lost orders in this period" />
            </Card>
          </div>
        </>
      ) : q.isLoading ? (
        <>
          <ChartSkeleton height={300} />
          <div className="grid gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2"><ChartSkeleton height={240} /></div>
            <ChartSkeleton height={240} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function Kpis({ a }: { a?: AnalyticsDto }) {
  if (!a) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => <KpiSkeleton key={i} spark={i < 4} />)}
      </div>
    );
  }
  const t = a.totals;
  const p = a.previous;
  const take = t.gmvPaise ? t.platformRevenuePaise / t.gmvPaise : 0;
  const cancelSpark = a.daily.map((d) => (d.orders ? d.cancelled / d.orders : 0));
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiTile
        label="GMV (delivered)"
        icon={<IndianRupee />}
        value={compactRupees(t.gmvPaise)}
        delta={<Delta current={t.gmvPaise} previous={p.gmvPaise} />}
        spark={a.daily.map((d) => d.gmvPaise).slice(0, -1)}
        sparkPrevious={a.previousDaily.map((d) => d.gmvPaise).slice(0, -1)}
      />
      <KpiTile
        label="Orders"
        icon={<ShoppingBag />}
        value={compactNumber(t.orders)}
        delta={<Delta current={t.orders} previous={p.orders} />}
        spark={a.daily.map((d) => d.orders).slice(0, -1)}
        sparkPrevious={a.previousDaily.map((d) => d.orders).slice(0, -1)}
        href="/orders"
      />
      <KpiTile
        label="Platform revenue"
        icon={<Percent />}
        value={compactRupees(t.platformRevenuePaise)}
        delta={<Delta current={t.platformRevenuePaise} previous={p.platformRevenuePaise} />}
        hint={`Take rate ${pct(take)} of GMV`}
      />
      <KpiTile
        label="Lost orders"
        icon={<Ban />}
        value={pct(t.cancellationRate)}
        tone={t.cancellationRate > 0.12 ? 'danger' : t.cancellationRate > 0.08 ? 'warning' : undefined}
        delta={<Delta current={t.cancellationRate} previous={p.cancellationRate} mode="points" goodWhenUp={false} />}
        spark={cancelSpark.slice(0, -1)}
        href="/analytics/operations"
      />
      <KpiTile
        label="Average order value"
        icon={<IndianRupee />}
        value={formatPaise(Math.round(t.aovPaise / 100) * 100)}
        delta={<Delta current={t.aovPaise} previous={p.aovPaise} />}
      />
      <KpiTile
        label="Ordering customers"
        icon={<Users />}
        value={compactNumber(t.activeCustomers)}
        delta={<Delta current={t.activeCustomers} previous={p.activeCustomers} />}
        hint={`${pct(t.repeatCustomerRate, 0)} ordered more than once`}
        href="/analytics/customers"
      />
      <KpiTile
        label="First-time customers"
        icon={<UserPlus />}
        value={compactNumber(t.newCustomers)}
        delta={<Delta current={t.newCustomers} previous={p.newCustomers} />}
        href="/analytics/customers"
      />
      <KpiTile
        label="Avg delivery time"
        icon={<Clock />}
        value={mins(t.avgDeliveryMinutes)}
        delta={<Delta current={t.avgDeliveryMinutes} previous={p.avgDeliveryMinutes} goodWhenUp={false} />}
        href="/analytics/operations"
      />
    </div>
  );
}

type Metric = 'orders' | 'gmv';

function Trend({ a }: { a: AnalyticsDto }) {
  const [metric, setMetric] = useState<Metric>('orders');
  const labels = a.daily.map((d) => shortDate(d.date));
  const cur = a.daily.map((d) => (metric === 'orders' ? d.orders : d.gmvPaise));
  const prev = a.previousDaily.map((d) => (metric === 'orders' ? d.orders : d.gmvPaise));
  const fmt = metric === 'orders' ? (v: number) => v.toLocaleString('en-IN') : compactRupees;
  const prevDate = (i: number) => {
    const d = new Date(`${a.daily[i].date}T00:00:00`);
    d.setDate(d.getDate() - a.days);
    return d.toISOString();
  };
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-4 text-brand-text" aria-hidden />
          {metric === 'orders' ? 'Orders' : 'Delivered GMV'} per day vs the previous {a.days} days
        </span>
      }
      actions={
        <div className="inline-flex rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Metric">
          {(
            [
              ['orders', 'Orders'],
              ['gmv', 'GMV'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              role="radio"
              aria-checked={metric === k}
              onClick={() => setMetric(k)}
              className={clsx('rounded-md px-2.5 py-1 text-xs font-semibold', metric === k ? 'bg-brand-soft text-brand-text' : 'text-muted hover:text-text')}>
              {l}
            </button>
          ))}
        </div>
      }>
      <LineChart
        ariaLabel={`${metric === 'orders' ? 'Orders' : 'GMV'} per day, this period and the previous one`}
        labels={labels}
        height={260}
        format={fmt}
        partialLast
        series={[
          { label: 'This period', values: cur, color: 'viz-1' },
          { label: 'Previous period', values: prev, color: 'muted', dashed: true },
        ]}
        tipTitle={(i) => (
          <>
            {weekdayDate(a.daily[i].date)} <span className="font-normal text-subtle">vs {shortDate(prevDate(i))}</span>
          </>
        )}
      />
    </Card>
  );
}

function Money({ a }: { a: AnalyticsDto }) {
  const r = a.revenue;
  const billed = r.itemTotalPaise + r.deliveryFeePaise + r.platformFeePaise + r.packagingFeePaise + r.taxPaise + r.tipPaise;
  const rows: [string, number, string?][] = [
    ['Food & items', r.itemTotalPaise],
    ['Delivery fees', r.deliveryFeePaise],
    ['Platform fees', r.platformFeePaise],
    ['Packaging', r.packagingFeePaise],
    ['Taxes', r.taxPaise],
    ['Tips', r.tipPaise],
    ['Discounts', -r.discountPaise, 'text-danger'],
  ];
  return (
    <div>
      <SectionTitle>Where the money goes</SectionTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="What customers paid for">
          <table className="w-full text-sm">
            <tbody>
              {rows.map(([label, v, cls]) => (
                <tr key={label} className="border-b border-border last:border-0">
                  <td className="py-2 text-muted">{label}</td>
                  <td className="py-2 text-right text-xs tabular-nums text-subtle">{billed ? pct(Math.abs(v) / billed, 0) : '—'}</td>
                  <td className={clsx('py-2 pl-4 text-right font-semibold tabular-nums', cls)}>{v < 0 ? `−${formatPaise(-v)}` : formatPaise(v)}</td>
                </tr>
              ))}
              <tr>
                <td className="pt-3 font-bold">Delivered GMV</td>
                <td />
                <td className="pt-3 pl-4 text-right font-extrabold tabular-nums">{formatPaise(a.totals.gmvPaise)}</td>
              </tr>
            </tbody>
          </table>
        </Card>
        <Card title="Who earned it">
          <SegmentedBar
            ariaLabel="Earnings split between restaurants, riders and Bocardo"
            format={compactRupees}
            parts={[
              { label: 'Restaurants', value: r.restaurantEarningsPaise, color: 'viz-1' },
              { label: 'Riders', value: r.riderEarningsPaise, color: 'viz-2' },
              { label: 'Bocardo', value: r.platformEarningsPaise, color: 'viz-3' },
            ]}
          />
          <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-border pt-4 text-center">
            <div>
              <dt className="text-xs text-muted">Take rate</dt>
              <dd className="text-lg font-bold">{pct(a.totals.gmvPaise ? r.platformEarningsPaise / a.totals.gmvPaise : 0)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Discount rate</dt>
              <dd className="text-lg font-bold">{pct(a.totals.gmvPaise ? r.discountPaise / a.totals.gmvPaise : 0)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Per delivery</dt>
              <dd className="text-lg font-bold">{a.totals.delivered ? compactRupees(r.platformEarningsPaise / a.totals.delivered) : '—'}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
