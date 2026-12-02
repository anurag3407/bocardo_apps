'use client';

import { Ban, Clock, IndianRupee, Percent, Repeat, ShoppingBag, Smartphone, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Card, ErrorNote, PageHeader, RoleGate, Stat, StatSkeleton, Tabs } from '@/components/ui';
import { BarChart, Delta, RankBars } from '@/components/ui/charts';
import { useAdminInsightsAnalytics } from '@/core/api/generated/admin/admin';
import { useCityScope } from '@/features/common/city-picker';
import { formatPaise } from '@/lib/format';

type Range = '7' | '14' | '30' | '90';
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const compactRupees = (paise: number) => {
  const r = paise / 100;
  return r >= 1e7 ? `₹${(r / 1e7).toFixed(1)}Cr` : r >= 1e5 ? `₹${(r / 1e5).toFixed(1)}L` : r >= 1e3 ? `₹${(r / 1e3).toFixed(1)}k` : `₹${Math.round(r)}`;
};

export function AnalyticsView() {
  const { cityId, picker } = useCityScope();
  const [range, setRange] = useState<Range>('14');
  const q = useAdminInsightsAnalytics({ cityId, days: Number(range) }, { query: { staleTime: 60_000 } });
  const a = q.data;
  const every = Number(range) > 30 ? 10 : Number(range) > 14 ? 4 : 1;

  return (
    <RoleGate permission="analytics.view">
      <PageHeader title="Analytics" subtitle="Demand, revenue and quality trends across the network" actions={picker} />
      <Tabs<Range>
        value={range}
        onChange={setRange}
        tabs={[
          { key: '7', label: '7 days' },
          { key: '14', label: '14 days' },
          { key: '30', label: '30 days' },
          { key: '90', label: '90 days' },
        ]}
      />
      <ErrorNote error={q.error} />

      {!a ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => <StatSkeleton key={i} />)}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div>
              <Stat label="GMV (delivered)" icon={<IndianRupee />} value={formatPaise(a.totals.gmvPaise)} />
              <div className="mt-1 px-1"><Delta current={a.totals.gmvPaise} previous={a.previous.gmvPaise} /></div>
            </div>
            <div>
              <Stat label="Orders" icon={<ShoppingBag />} value={a.totals.orders.toLocaleString('en-IN')} hint={`${a.totals.delivered} delivered`} />
              <div className="mt-1 px-1"><Delta current={a.totals.orders} previous={a.previous.orders} /></div>
            </div>
            <div>
              <Stat label="Average order value" icon={<IndianRupee />} value={formatPaise(a.totals.aovPaise)} />
              <div className="mt-1 px-1"><Delta current={a.totals.aovPaise} previous={a.previous.aovPaise} /></div>
            </div>
            <div>
              <Stat
                label="Cancellation rate"
                icon={<Ban />}
                value={pct(a.totals.cancellationRate)}
                tone={a.totals.cancellationRate > 0.08 ? 'danger' : undefined}
                hint={`${a.totals.cancelled} cancelled or rejected`}
              />
              <div className="mt-1 px-1">
                <Delta current={a.totals.cancellationRate} previous={a.previous.cancellationRate} goodWhenUp={false} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Platform revenue" icon={<Percent />} value={formatPaise(a.totals.platformRevenuePaise)} hint={`Discounts given ${formatPaise(a.totals.discountPaise)}`} />
            <Stat label="Avg delivery time" icon={<Clock />} value={a.totals.avgDeliveryMinutes ? `${a.totals.avgDeliveryMinutes} min` : '—'} />
            <Stat label="Customers" icon={<UserPlus />} value={a.totals.activeCustomers.toLocaleString('en-IN')} hint={`${a.totals.newCustomers} first-time`} />
            <Stat label="Repeat customers" icon={<Repeat />} value={pct(a.totals.repeatCustomerRate)} hint={`Online payments ${pct(a.totals.onlineShare)}`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Orders per day">
              <BarChart
                ariaLabel="Orders per day"
                labelEvery={every}
                data={a.daily.map((d) => ({
                  label: shortDate(d.date),
                  value: d.orders,
                  tip: (
                    <>
                      <div className="font-semibold">{shortDate(d.date)}</div>
                      <div className="tabular-nums text-muted">{d.orders} orders · {d.delivered} delivered · {d.cancelled} cancelled</div>
                    </>
                  ),
                }))}
              />
            </Card>
            <Card title="GMV per day">
              <BarChart
                ariaLabel="Delivered GMV per day"
                labelEvery={every}
                format={compactRupees}
                data={a.daily.map((d) => ({ label: shortDate(d.date), value: d.gmvPaise }))}
              />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="When people order (IST)" className="lg:col-span-2">
              <BarChart
                ariaLabel="Orders by hour of day"
                labelEvery={3}
                height={150}
                data={a.hourly.map((v, h) => ({ label: `${h}:00`, value: v }))}
              />
            </Card>
            <Card title="Why orders fail">
              <RankBars rows={a.cancellationReasons.map((r) => ({ label: r.reason, value: r.count }))} />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Top restaurants">
              <RankBars
                rows={a.topRestaurants.map((r) => ({
                  label: r.name,
                  sub: `${formatPaise(r.gmvPaise)} GMV · ★ ${r.ratingAvg || '—'}`,
                  value: r.orders,
                }))}
              />
            </Card>
            <Card title="Top dishes" actions={<Smartphone className="size-4 text-subtle" aria-hidden />}>
              <RankBars rows={a.topDishes.map((d) => ({ label: d.name, sub: d.restaurantName, value: d.quantity }))} />
            </Card>
          </div>
        </div>
      )}
    </RoleGate>
  );
}
