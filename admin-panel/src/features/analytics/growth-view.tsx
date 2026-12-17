'use client';

import clsx from 'clsx';
import { Ban, Clock, IndianRupee, Percent, ShoppingBag, Sparkles, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { ChartSkeleton, Delta, Heatmap, KpiSkeleton, KpiTile, LineChart, RankBars, SegmentedBar } from '@/components/ui/charts';
import { asOf, ReportNotice, useSalesReport } from './report-state';
import { costSummary } from './cost-model';
import type { AnalyticsDto } from '@/core/api/generated/model';
import { compactNumber, compactRupees, formatPaise, mins, pct, shortDate, weekdayDate } from '@/lib/format';
import { InsightList, useAnalyticsScope } from './scope';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 24 }, (_, h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`));

export function GrowthView() {
  const { params } = useAnalyticsScope();
  const { query: q, data: a, period } = useSalesReport(params);

  return (
    <div className={clsx('flex flex-col gap-8 transition-opacity', q.isFetching && a && 'opacity-70')}>
      <ReportNotice offline={q.isPaused} error={q.error} cached={!!a} retry={() => void q.refetch()} />
      {a && <p className="text-xs text-muted">{period} · Through {asOf(a.asOf || q.dataUpdatedAt)} · Compared with the same time in the previous {a.days} days</p>}
      {a || q.isLoading ? <Kpis a={a} /> : null}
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
                  {a.paymentMix.online + a.paymentMix.paymentFailed
                    ? `${pct(a.paymentMix.paymentFailed / (a.paymentMix.online + a.paymentMix.paymentFailed))} of online attempts. Failed payments are excluded from order totals.`
                    : 'No completed online payment attempts in this period.'}
                </div>
              </div>
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Top restaurants">
              <RankBars rows={a.topRestaurants.map((r) => ({ label: r.name, sub: `${compactRupees(r.gmvPaise)} sales · ★ ${r.ratingAvg || '—'}`, value: r.orders }))} />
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
  const { platform, previousPlatform, coverage } = costSummary(a);
  const cancelSpark = a.daily.map((d) => (d.orders ? d.cancelled / d.orders : 0));
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiTile
        label="Delivered sales"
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
        href="/orders?status=all"
      />
      <KpiTile
        label="Bocardo before refunds"
        icon={<Percent />}
        value={platform === null ? '—' : compactRupees(platform)}
        delta={platform !== null && previousPlatform !== null && previousPlatform > 0 ? <Delta current={platform} previous={previousPlatform} /> : null}
        href="/analytics/costs"
        hint={platform === null ? coverage : 'See costs & refunds →'}
      />
      <KpiTile
        label="Lost orders"
        icon={<Ban />}
        value={pct(t.orders ? t.cancellationRate : null)}
        tone={t.cancellationRate > 0.12 ? 'danger' : t.cancellationRate > 0.08 ? 'warning' : undefined}
        delta={<Delta current={t.orders ? t.cancellationRate : null} previous={p.orders ? p.cancellationRate : null} mode="points" goodWhenUp={false} />}
        spark={cancelSpark.slice(0, -1)}
        href="/analytics/operations"
      />
      <KpiTile
        label="Average order value"
        icon={<IndianRupee />}
        value={t.delivered ? formatPaise(t.aovPaise) : '—'}
        delta={<Delta current={t.delivered ? t.aovPaise : null} previous={p.delivered ? p.aovPaise : null} />}
      />
      <KpiTile
        label="Ordering customers"
        icon={<Users />}
        value={compactNumber(t.activeCustomers)}
        delta={<Delta current={t.activeCustomers} previous={p.activeCustomers} />}
        hint={t.activeCustomers ? `${pct(t.repeatCustomerRate, 0)} ordered more than once` : 'No orders yet'}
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
    const d = new Date(`${a.daily[i].date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - a.days);
    return d.toISOString();
  };
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-4 text-brand-text" aria-hidden />
          {metric === 'orders' ? 'Orders' : 'Delivered sales'} per day vs the previous {a.days} days
        </span>
      }
      actions={
        <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Metric">
          {(
            [
              ['orders', 'Orders'],
              ['gmv', 'Sales'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              aria-pressed={metric === k}
              onClick={() => setMetric(k)}
              className={clsx('rounded-md px-2.5 py-1 text-xs font-semibold', metric === k ? 'bg-brand-soft text-brand-text' : 'text-muted hover:text-text')}>
              {l}
            </button>
          ))}
        </div>
      }>
      <LineChart
        ariaLabel={`${metric === 'orders' ? 'Orders' : 'sales'} per day, this period and the previous one`}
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
