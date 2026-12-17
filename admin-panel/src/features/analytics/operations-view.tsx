'use client';

import clsx from 'clsx';
import { Bike, ChefHat, Clock, Send, Timer, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui';
import { BarChart, ChartSkeleton, EmptyChart, Funnel, intensity, KpiSkeleton, KpiTile, LineChart, Meter, RankBars, SegmentedBar } from '@/components/ui/charts';
import { useAdminInsightsAnalyticsOperations } from '@/core/api/generated/admin/admin';
import type { OpsAnalyticsDto } from '@/core/api/generated/model';
import { compactRupees, humanize, mins, pct, shortDate, weekdayDate } from '@/lib/format';
import { asOf, denied, ReportNotice } from './report-state';
import { InsightList, SectionTitle, useAnalyticsScope } from './scope';

export function OperationsView() {
  const { params } = useAnalyticsScope();
  const q = useAdminInsightsAnalyticsOperations(params, { query: { staleTime: 60_000, refetchInterval: 180_000 } });
  const o = denied(q.error) ? undefined : q.data;
  const notice = <ReportNotice offline={q.isPaused} error={q.error} cached={!!o} retry={() => void q.refetch()} />;
  if (!o && !q.isLoading) return notice;

  return (
    <div className={clsx('flex flex-col gap-8 transition-opacity', q.isFetching && o && 'opacity-70')}>
      {notice}
      {q.dataUpdatedAt > 0 && <p className="text-xs text-muted">Last checked {asOf(q.dataUpdatedAt)}</p>}
      {o ? <Kpis o={o} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <KpiSkeleton key={i} spark={false} />)}
        </div>
      )}
      <InsightList insights={o?.insights} loading={q.isLoading} />
      {o ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Order pipeline" actions={<span className="text-xs text-muted">Orders reaching each step</span>}>
              <Funnel steps={o.funnel.map((f) => ({ label: f.label, value: f.orders }))} />
            </Card>
            <Card title="Where the time goes" actions={<span className="text-xs text-muted">Median minutes per step</span>}>
              <StageBar o={o} />
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Median delivery time per day">
              <LineChart
                ariaLabel="Median minutes from placed to delivered, per day"
                labels={o.daily.map((d) => shortDate(d.date))}
                series={[{ label: 'Median delivery', values: o.daily.map((d) => d.deliveredP50Minutes) }]}
                format={(v) => `${Math.round(v * 10) / 10} min`}
                axisFormat={(v) => `${v}`}
                partialLast
                tipTitle={(i) => weekdayDate(o.daily[i].date)}
              />
            </Card>
            <Card title="On time vs lost, per day">
              <LineChart
                ariaLabel="Share of deliveries on time and share of orders lost, per day"
                labels={o.daily.map((d) => shortDate(d.date))}
                yMax={1}
                area={false}
                series={[
                  { label: 'On time', values: o.daily.map((d) => d.onTimeRate), color: 'viz-1' },
                  { label: 'Lost', values: o.daily.map((d) => d.cancellationRate), color: 'viz-2' },
                ]}
                format={(v) => pct(v)}
                axisFormat={(v) => `${Math.round(v * 100)}%`}
                partialLast
                tipTitle={(i) => weekdayDate(o.daily[i].date)}
              />
            </Card>
          </div>

          <Zones o={o} />

          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="Distance vs speed">
              <BarChart
                ariaLabel="Median delivery minutes by distance"
                format={(v) => `${Math.round(v)}`}
                data={o.distance.map((d) => ({
                  label: d.bucket,
                  value: d.deliveredP50Minutes ?? 0,
                  tip: (
                    <>
                      <div className="font-semibold text-text">{d.bucket}</div>
                      <div className="tabular-nums text-muted">{mins(d.deliveredP50Minutes)} median · {d.orders} orders</div>
                      <div className="tabular-nums text-muted">{pct(d.onTimeRate, 0)} on time</div>
                    </>
                  ),
                }))}
              />
              <p className="mt-2 text-xs text-subtle">Median minutes from placed to delivered, by distance from restaurant to customer.</p>
            </Card>
            <Card title="Rider offers">
              <Dispatch o={o} />
            </Card>
            <Card title="Where orders are lost">
              <RankBars rows={o.cancelledAtStage.filter((s) => s.count > 0).map((s) => ({ label: s.stage, value: s.count }))} empty="No lost orders in this period" />
              {o.cancelledBy.length ? (
                <div className="mt-5 border-t border-border pt-4">
                  <div className="mb-2 text-xs font-semibold text-muted">Cancelled by</div>
                  <ul className="flex flex-wrap gap-2">
                    {o.cancelledBy.map((c) => (
                      <li key={c.actor} className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs">
                        <span className="capitalize text-muted">{humanize(c.actor)}</span> <span className="font-bold tabular-nums">{c.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Card>
          </div>
        </>
      ) : q.isLoading ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <ChartSkeleton height={260} />
          <ChartSkeleton height={260} />
        </div>
      ) : null}
    </div>
  );
}

function Kpis({ o }: { o: OpsAnalyticsDto }) {
  const onTime = o.sla.deliveredWithEta ? o.sla.onTimeRate : null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <KpiTile label="Median delivery" icon={<Clock />} value={mins(o.stages.total.p50)} hint={o.stages.total.p90 !== null ? `9 in 10 within ${mins(o.stages.total.p90)}` : 'No delivery times yet'} />
      <KpiTile
        label="On time"
        icon={<Timer />}
        value={pct(onTime, 0)}
        tone={onTime === null ? undefined : onTime < 0.75 ? 'danger' : onTime < 0.9 ? 'warning' : 'success'}
        hint={o.sla.lateP90Minutes !== null ? `9 in 10 late orders within ${o.sla.lateP90Minutes} min of estimate` : 'Compared with the promised time'}
      />
      <KpiTile
        label="Prep overruns"
        icon={<ChefHat />}
        value={pct(o.sla.prepOverrunRate, 0)}
        tone={o.sla.prepOverrunRate > 0.4 ? 'warning' : undefined}
        hint="Kitchens slower than they promised"
      />
      <KpiTile
        label="Offer acceptance"
        icon={<Send />}
        value={pct(o.dispatch.offers ? o.dispatch.acceptanceRate : null, 0)}
        tone={o.dispatch.offers && o.dispatch.acceptanceRate < 0.6 ? 'warning' : undefined}
        hint={`${o.dispatch.offers.toLocaleString('en-IN')} offers sent to riders`}
      />
      <KpiTile label="Time to assign" icon={<Bike />} value={mins(o.dispatch.timeToAssignP50Minutes)} hint={o.dispatch.offersPerAssignedOrder ? `${o.dispatch.offersPerAssignedOrder} offers per order` : 'Median, first offer to accept'} />
      <KpiTile
        label="No rider found"
        icon={<TriangleAlert />}
        value={o.dispatch.failedOrders}
        tone={o.dispatch.failedOrders >= 5 ? 'danger' : o.dispatch.failedOrders > 0 ? 'warning' : undefined}
        hint="No available rider accepted"
        href="/orders?status=failed_dispatch"
      />
    </div>
  );
}

/** The four steps of an order as one bar: ordinal ramp of one hue (steps are ordered, not categories). */
function StageBar({ o }: { o: OpsAnalyticsDto }) {
  const steps = [
    { label: 'Restaurant accepts', s: o.stages.accept, shade: 0.45 },
    { label: 'Kitchen prepares', s: o.stages.prep, shade: 0.65 },
    { label: 'Rider waits at pickup', s: o.stages.pickupWait, shade: 0.82 },
    { label: 'Ride to customer', s: o.stages.ride, shade: 1 },
  ];
  const total = steps.reduce((a, x) => a + (x.s.p50 ?? 0), 0);
  if (!total) return <EmptyChart>No delivered orders in this period yet</EmptyChart>;
  return (
    <div>
      <div className="flex h-7 gap-[2px]" role="img" aria-label={steps.map((x) => `${x.label} ${mins(x.s.p50)}`).join(', ')}>
        {steps.map((x) =>
          (x.s.p50 ?? 0) > 0 ? (
            <div
              key={x.label}
              className="flex items-center overflow-hidden rounded-[4px] px-2 text-[11px] font-bold"
              style={{ flexGrow: x.s.p50 ?? 0, flexBasis: 0, background: intensity(x.shade), color: x.shade >= 0.8 ? '#fff' : 'var(--text)' }}
              title={`${x.label}: ${mins(x.s.p50)}`}>
              {(x.s.p50 ?? 0) / total >= 0.12 ? `${Math.round(x.s.p50 ?? 0)}m` : ''}
            </div>
          ) : null,
        )}
      </div>
      <table className="mt-4 w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-subtle">
            <th className="pb-2 font-semibold">Step</th>
            <th className="pb-2 text-right font-semibold">Median</th>
            <th className="pb-2 text-right font-semibold">Slowest 10%</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((x) => (
            <tr key={x.label} className="border-t border-border">
              <td className="py-2">
                <span className="flex items-center gap-2">
                  <span className="size-2.5 rounded-[3px]" style={{ background: intensity(x.shade) }} aria-hidden />
                  {x.label}
                </span>
              </td>
              <td className="py-2 text-right font-semibold tabular-nums">{mins(x.s.p50)}</td>
              <td className="py-2 text-right tabular-nums text-muted">{mins(x.s.p90)}</td>
            </tr>
          ))}
          <tr className="border-t border-border">
            <td className="pt-2 font-bold">Placed → delivered</td>
            <td className="pt-2 text-right font-extrabold tabular-nums">{mins(o.stages.total.p50)}</td>
            <td className="pt-2 text-right font-semibold tabular-nums text-muted">{mins(o.stages.total.p90)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Dispatch({ o }: { o: OpsAnalyticsDto }) {
  const d = o.dispatch;
  if (!d.offers) return <EmptyChart>No rider offers in this period yet</EmptyChart>;
  return (
    <div>
      <SegmentedBar
        ariaLabel="What happened to rider offers"
        parts={[
          { label: 'Accepted', value: d.accepted, color: 'viz-1' },
          { label: 'Declined', value: d.rejected, color: 'viz-2' },
          { label: 'Expired unanswered', value: d.expired, color: 'viz-3' },
        ]}
      />
      <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4">
        <div>
          <dt className="text-xs text-muted">Offers per assigned order</dt>
          <dd className="text-lg font-bold">{d.offersPerAssignedOrder ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">First offer → accepted</dt>
          <dd className="text-lg font-bold">{mins(d.timeToAssignP50Minutes)}</dd>
        </div>
      </dl>
    </div>
  );
}

function Zones({ o }: { o: OpsAnalyticsDto }) {
  return (
    <div>
      <SectionTitle aside={<span className="text-xs text-muted">Sorted by orders</span>}>Zones</SectionTitle>
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-2 text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Zone</th>
                <th className="px-4 py-2.5 text-right font-semibold">Orders</th>
                <th className="px-4 py-2.5 text-right font-semibold">Sales</th>
                <th className="px-4 py-2.5 text-right font-semibold">Average basket</th>
                <th className="px-4 py-2.5 text-right font-semibold">Lost</th>
                <th className="px-4 py-2.5 text-right font-semibold">Median delivery</th>
                <th className="w-48 px-4 py-2.5 font-semibold">On time</th>
              </tr>
            </thead>
            <tbody>
              {o.zones.length ? (
                o.zones.map((z) => (
                  <tr key={z.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-semibold">{z.name}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{z.orders.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{compactRupees(z.gmvPaise)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{compactRupees(z.aovPaise)}</td>
                    <td className={clsx('px-4 py-3 text-right tabular-nums', z.cancellationRate > 0.12 && 'font-semibold text-danger')}>{pct(z.cancellationRate)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{mins(z.deliveredP50Minutes)}</td>
                    <td className="px-4 py-3">
                      {z.onTimeRate === null ? (
                        <span className="text-xs text-subtle">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <Meter value={z.onTimeRate} tone={z.onTimeRate < 0.75 ? 'danger' : z.onTimeRate < 0.9 ? 'warning' : 'success'} label={`${z.name} on time`} />
                          </div>
                          <span className="w-10 text-right text-xs font-semibold tabular-nums">{pct(z.onTimeRate, 0)}</span>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-muted">No orders in this period yet</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
