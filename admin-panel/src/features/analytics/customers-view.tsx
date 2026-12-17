'use client';

import clsx from 'clsx';
import { CalendarClock, IndianRupee, Repeat, ShoppingBasket, UserCheck, Users } from 'lucide-react';
import { Card } from '@/components/ui';
import { BarChart, ChartSkeleton, EmptyChart, intensity, KpiSkeleton, KpiTile, LineChart, StackedBars } from '@/components/ui/charts';
import { useAdminInsightsAnalyticsCustomers } from '@/core/api/generated/admin/admin';
import type { CustomerAnalyticsDto } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { compactNumber, compactRupees, pct, shortDate, weekdayDate } from '@/lib/format';
import { asOf, denied, ReportNotice } from './report-state';
import { InsightList, SectionTitle, useAnalyticsScope } from './scope';

export function CustomersView() {
  const { params } = useAnalyticsScope();
  const q = useAdminInsightsAnalyticsCustomers(params, { query: { staleTime: 60_000, refetchInterval: 180_000 } });
  const c = denied(q.error) ? undefined : q.data;
  const notice = <ReportNotice offline={q.isPaused} error={q.error} cached={!!c} retry={() => void q.refetch()} />;
  if (!c && !q.isLoading) return notice;

  return (
    <div className={clsx('flex flex-col gap-8 transition-opacity', q.isFetching && c && 'opacity-70')}>
      {notice}
      {q.dataUpdatedAt > 0 && <p className="text-xs text-muted">Last checked {asOf(q.dataUpdatedAt)}</p>}
      {c ? <Kpis c={c} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <KpiSkeleton key={i} spark={false} />)}
        </div>
      )}
      <InsightList insights={c?.insights} loading={q.isLoading} />
      {c ? (
        <>
          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="New vs returning customers per day" className="xl:col-span-2">
              <StackedBars
                ariaLabel="Customers ordering each day, new and returning"
                labels={c.daily.map((d) => shortDate(d.date))}
                series={[
                  { label: 'Returning', values: c.daily.map((d) => d.returningCustomers), color: 'viz-1' },
                  { label: 'First order', values: c.daily.map((d) => d.newCustomers), color: 'viz-2' },
                ]}
                height={230}
              />
            </Card>
            <Card title="Sign-ups per day">
              <LineChart
                ariaLabel="New customer accounts per day"
                labels={c.daily.map((d) => shortDate(d.date))}
                series={[{ label: 'Sign-ups', values: c.daily.map((d) => d.signups) }]}
                height={230}
                partialLast
                tipTitle={(i) => weekdayDate(c.daily[i].date)}
              />
            </Card>
          </div>
          <Cohorts c={c} />
          <div className="grid gap-4 xl:grid-cols-5">
            <Card title="How often customers ordered" className="xl:col-span-2">
              <BarChart
                ariaLabel="Customers by number of orders this period"
                data={c.frequency.map((f) => ({ label: f.bucket, value: f.customers }))}
                height={200}
              />
              <p className="mt-2 text-xs text-subtle">Customers who ordered in this period, by how many orders they placed.</p>
            </Card>
            <Card title="Coupon performance" className="xl:col-span-3">
              <Coupons c={c} />
            </Card>
          </div>
        </>
      ) : q.isLoading ? (
        <ChartSkeleton height={320} />
      ) : null}
    </div>
  );
}

function Kpis({ c }: { c: CustomerAnalyticsDto }) {
  const { can } = useAccess();
  const l = c.lifetime;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <KpiTile label="Customers (all time)" icon={<Users />} value={compactNumber(l.customers)} hint="with a delivered order" href={can('customers.view') ? '/users' : undefined} />
      <KpiTile label="Repeat customers" icon={<Repeat />} value={pct(l.customers ? l.repeatRate : null, 0)} hint="2+ delivered orders" tone={l.customers >= 20 && l.repeatRate < 0.25 ? 'warning' : undefined} />
      <KpiTile label="Orders per customer" icon={<ShoppingBasket />} value={l.ordersPerCustomer ?? '—'} hint="lifetime average" />
      <KpiTile label="Value per customer" icon={<IndianRupee />} value={l.customers ? compactRupees(l.gmvPerCustomerPaise) : '—'} hint="lifetime delivered sales" />
      <KpiTile label="Days to 2nd order" icon={<CalendarClock />} value={l.daysToSecondOrderP50 ?? '—'} hint="median" />
      <KpiTile
        label="Sign-up → first order"
        icon={<UserCheck />}
        value={pct(c.signups.total ? c.signups.conversionRate : null, 0)}
        hint={`${c.signups.ordered} of ${c.signups.total} new accounts`}
        tone={c.signups.total >= 20 && c.signups.conversionRate < 0.3 ? 'warning' : undefined}
      />
    </div>
  );
}

/** Retention triangle: shade = share of the cohort that ordered N weeks after their first order. */
function Cohorts({ c }: { c: CustomerAnalyticsDto }) {
  const weeks = Math.max(0, ...c.cohorts.map((r) => r.retention.length));
  const any = c.cohorts.some((r) => r.customers > 0);
  return (
    <div>
      <SectionTitle aside={<span className="text-xs text-muted">How many people came back in each week after their first order</span>}>Who came back?</SectionTitle>
      <Card>
        {!any ? (
          <EmptyChart>No first orders in the last 8 weeks yet</EmptyChart>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-xs">
              <thead>
                <tr className="text-subtle">
                  <th className="pb-1 pr-3 text-left font-semibold">First order week</th>
                  <th className="pb-1 pr-3 text-right font-semibold">Customers</th>
                  {Array.from({ length: weeks }, (_, k) => (
                    <th key={k} className="pb-1 text-center font-semibold">{k === 0 ? 'Week 0' : `+${k}`}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c.cohorts.map((row) => (
                  <tr key={row.week}>
                    <td className="whitespace-nowrap pr-3 font-semibold">{shortDate(row.week)}</td>
                    <td className="pr-3 text-right tabular-nums text-muted">{row.customers}</td>
                    {Array.from({ length: weeks }, (_, k) => {
                      const v = row.retention[k];
                      if (v === undefined) return <td key={k} />;
                      // week 0 is 100% by definition: keep it neutral so the eye goes to weeks 1+
                      const shade = k === 0 ? null : Math.min(1, v / 0.6);
                      return (
                        <td
                          key={k}
                          title={`${shortDate(row.week)} cohort, week ${k}: ${pct(v, 0)}`}
                          className="h-8 min-w-12 rounded-[4px] text-center font-semibold tabular-nums"
                          style={{
                            background: row.customers === 0 ? 'transparent' : shade === null ? 'var(--surface-2)' : intensity(shade),
                            color: shade !== null && shade > 0.55 ? '#fff' : 'var(--text)',
                          }}>
                          {row.customers === 0 ? '' : pct(v, 0)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Coupons({ c }: { c: CustomerAnalyticsDto }) {
  if (!c.coupons.length) return <EmptyChart>No coupons redeemed in this period</EmptyChart>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wider text-subtle">
          <tr>
            <th className="pb-2 font-semibold">Code</th>
            <th className="pb-2 text-right font-semibold">Uses</th>
            <th className="pb-2 text-right font-semibold">Discount</th>
            <th className="pb-2 text-right font-semibold">Sales</th>
            <th className="pb-2 text-right font-semibold" title="Delivered Sales per rupee of discount">Sales / ₹1</th>
            <th className="pb-2 text-right font-semibold">First orders</th>
          </tr>
        </thead>
        <tbody>
          {c.coupons.map((k) => (
            <tr key={k.id} className="border-t border-border">
              <td className="py-2"><code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs font-bold">{k.code}</code></td>
              <td className="py-2 text-right tabular-nums">{k.redemptions}</td>
              <td className="py-2 text-right tabular-nums">{compactRupees(k.discountPaise)}</td>
              <td className="py-2 text-right tabular-nums">{compactRupees(k.gmvPaise)}</td>
              <td className="py-2 text-right font-semibold tabular-nums">{k.discountPaise ? `₹${(k.gmvPaise / k.discountPaise).toFixed(1)}` : '—'}</td>
              <td className={clsx('py-2 text-right tabular-nums', k.newCustomerShare >= 0.5 && 'font-semibold text-success')}>{pct(k.newCustomerShare, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
