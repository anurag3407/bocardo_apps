'use client';

import clsx from 'clsx';
import { ArrowDown, ArrowUp, Bike, Flag, Search, Star, Store, Truck } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Badge, Card } from '@/components/ui';
import { BarChart, ChartSkeleton, KpiSkeleton, KpiTile, Meter } from '@/components/ui/charts';
import { useAdminInsightsAnalyticsPartners } from '@/core/api/generated/admin/admin';
import type { PartnerAnalyticsDto, PartnerAnalyticsDtoRestaurantsItem, PartnerAnalyticsDtoRidersItem } from '@/core/api/generated/model';
import { compactRupees, humanize, mins, pct } from '@/lib/format';
import { asOf, denied, ReportNotice } from './report-state';
import { InsightList, SectionTitle, useAnalyticsScope } from './scope';

export function PartnersView() {
  const { params } = useAnalyticsScope();
  const q = useAdminInsightsAnalyticsPartners(params, { query: { staleTime: 60_000, refetchInterval: 180_000 } });
  const d = denied(q.error) ? undefined : q.data;
  const notice = <ReportNotice offline={q.isPaused} error={q.error} cached={!!d} retry={() => void q.refetch()} />;
  if (!d && !q.isLoading) return notice;

  return (
    <div className={clsx('flex flex-col gap-8 transition-opacity', q.isFetching && d && 'opacity-70')}>
      {notice}
      {q.dataUpdatedAt > 0 && <p className="text-xs text-muted">Last checked {asOf(q.dataUpdatedAt)}</p>}
      {d ? <Supply d={d} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => <KpiSkeleton key={i} spark={false} />)}
        </div>
      )}
      <InsightList insights={d?.insights} loading={q.isLoading} />
      {d ? (
        <>
          <RestaurantTable rows={d.restaurants} />
          <RiderTable rows={d.riders} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Restaurant ratings">
              <Stars counts={d.ratingDistribution.restaurant} label="Restaurant ratings by stars" />
            </Card>
            <Card title="Rider ratings">
              <Stars counts={d.ratingDistribution.rider} label="Rider ratings by stars" />
            </Card>
          </div>
        </>
      ) : q.isLoading ? (
        <ChartSkeleton height={360} />
      ) : null}
    </div>
  );
}

const avgStars = (counts: number[]) => {
  const n = counts.reduce((a, b) => a + b, 0);
  return n ? Math.round((counts.reduce((a, c, i) => a + c * (i + 1), 0) / n) * 10) / 10 : null;
};

function Supply({ d }: { d: PartnerAnalyticsDto }) {
  const s = d.supply;
  const share = s.ridersApproved ? s.ridersActive / s.ridersApproved : 0;
  const restStars = avgStars(d.ratingDistribution.restaurant);
  const riderStars = avgStars(d.ratingDistribution.rider);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <KpiTile label="Restaurants with orders" icon={<Store />} value={`${s.restaurantsWithOrders} / ${s.restaurantsLive}`} hint="of live restaurants" href="/restaurants" />
      <KpiTile
        label="Riders who delivered"
        icon={<Bike />}
        value={`${s.ridersActive} / ${s.ridersApproved}`}
        hint={<span className="mt-1 block"><Meter value={share} label="Share of approved riders who delivered" /></span>}
        href="/riders"
      />
      <KpiTile label="Deliveries per rider" icon={<Truck />} value={s.deliveriesPerActiveRiderPerDay ?? '—'} hint="per active rider per day" />
      <KpiTile label="Restaurant rating" icon={<Star />} value={restStars ? `★ ${restStars.toFixed(1)}` : '—'} hint={`${d.ratingDistribution.restaurant.reduce((a, b) => a + b, 0)} ratings this period`} />
      <KpiTile label="Rider rating" icon={<Star />} value={riderStars ? `★ ${riderStars.toFixed(1)}` : '—'} hint={`${d.ratingDistribution.rider.reduce((a, b) => a + b, 0)} ratings this period`} />
    </div>
  );
}

function Stars({ counts, label }: { counts: number[]; label: string }) {
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    <BarChart
      ariaLabel={label}
      height={160}
      data={counts.map((c, i) => ({
        label: `${i + 1}★`,
        value: c,
        tip: (
          <>
            <div className="font-semibold text-text">{i + 1} star{i ? 's' : ''}</div>
            <div className="tabular-nums text-muted">{c} ratings · {pct(total ? c / total : 0, 0)}</div>
          </>
        ),
      }))}
    />
  );
}

// ── Sortable scorecard ─────────────────────────────────────────────────────

interface Col<T> {
  key: string;
  header: string;
  sort?: (r: T) => number | string | null;
  cell: (r: T) => ReactNode;
  align?: 'right';
  className?: string;
}

function ScoreTable<T extends { id: string; name: string; flags: string[] }>({
  title,
  rows,
  cols,
  defaultSort,
  noun,
}: {
  title: string;
  rows: T[];
  cols: Col<T>[];
  defaultSort: string;
  noun: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: defaultSort, dir: -1 });
  const [query, setQuery] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const flagged = rows.filter((r) => r.flags.length).length;

  const shown = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key);
    const needle = query.trim().toLowerCase();
    return rows
      .filter((r) => (!flaggedOnly || r.flags.length) && (!needle || r.name.toLowerCase().includes(needle)))
      .sort((a, b) => {
        const va = col?.sort?.(a) ?? null;
        const vb = col?.sort?.(b) ?? null;
        if (va === vb) return 0;
        if (va === null) return 1; // nulls last in both directions
        if (vb === null) return -1;
        return (va > vb ? 1 : -1) * sort.dir;
      });
  }, [rows, cols, sort, query, flaggedOnly]);

  return (
    <div>
      <SectionTitle
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Find a ${noun}`}
                aria-label={`Find a ${noun}`}
                className="h-8 w-44 rounded-lg border border-border bg-surface pl-8 pr-2 text-xs outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
              />
            </label>
            <button
              onClick={() => setFlaggedOnly((v) => !v)}
              aria-pressed={flaggedOnly}
              disabled={!flagged}
              className={clsx(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition disabled:opacity-50',
                flaggedOnly ? 'border-danger/40 bg-danger-soft text-danger' : 'border-border bg-surface text-muted hover:text-text',
              )}>
              <Flag className="size-3.5" aria-hidden />
              Flagged ({flagged})
            </button>
          </div>
        }>
        {title}
      </SectionTitle>
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface-2 text-[11px] uppercase tracking-wider text-muted">
              <tr>
                {cols.map((c) => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} className={clsx('whitespace-nowrap px-4 py-2.5 font-semibold', c.align === 'right' && 'text-right', c.className)} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                      {c.sort ? (
                        <button
                          onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : -1 }))}
                          className={clsx('inline-flex items-center gap-1 uppercase hover:text-text', active && 'text-text')}>
                          {c.header}
                          {active ? sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                        </button>
                      ) : (
                        c.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.length ? (
                shown.map((r) => (
                  <tr key={r.id} className={clsx('border-b border-border last:border-0', r.flags.length && 'bg-danger-soft/30')}>
                    {cols.map((c) => (
                      <td key={c.key} className={clsx('px-4 py-3 align-middle', c.align === 'right' && 'whitespace-nowrap text-right tabular-nums', c.className)}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={cols.length} className="px-4 py-10 text-center text-sm text-muted">
                    {rows.length ? 'Nothing matches these filters' : 'No activity in this period yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const Flags = ({ flags }: { flags: string[] }) =>
  flags.length ? (
    <div className="mt-1 flex flex-wrap gap-1">
      {flags.map((f) => <Badge key={f} tone="danger">{f.toLowerCase()}</Badge>)}
    </div>
  ) : null;

const RateCell = ({ value, warnBelow, label }: { value: number | null; warnBelow: number; label: string }) =>
  value === null ? (
    <span className="text-xs text-subtle">—</span>
  ) : (
    <div className="flex min-w-28 items-center gap-2">
      <div className="flex-1">
        <Meter value={value} tone={value < warnBelow ? 'danger' : 'brand'} label={label} />
      </div>
      <span className={clsx('w-9 text-right text-xs font-semibold tabular-nums', value < warnBelow && 'text-danger')}>{pct(value, 0)}</span>
    </div>
  );

const Rating = ({ rating, n }: { rating: number | null; n: number }) =>
  rating === null ? <span className="text-xs text-subtle">—</span> : (
    <span className="whitespace-nowrap">
      <span className={clsx('font-semibold', rating < 3.5 && 'text-danger')}>★ {rating.toFixed(1)}</span> <span className="text-xs text-subtle">({n})</span>
    </span>
  );

function RestaurantTable({ rows }: { rows: PartnerAnalyticsDtoRestaurantsItem[] }) {
  const cols: Col<PartnerAnalyticsDtoRestaurantsItem>[] = [
    { key: 'name', header: 'Restaurant', sort: (r) => r.name.toLowerCase(), cell: (r) => (
      <div className="min-w-40">
        <div className="font-semibold">{r.name}</div>
        {r.cityName ? <div className="text-xs text-muted">{r.cityName}</div> : null}
        <Flags flags={r.flags} />
      </div>
    ) },
    { key: 'orders', header: 'Orders', align: 'right', sort: (r) => r.orders, cell: (r) => r.orders.toLocaleString('en-IN') },
    { key: 'gmv', header: 'Sales', align: 'right', sort: (r) => r.gmvPaise, cell: (r) => compactRupees(r.gmvPaise) },
    { key: 'revenue', header: 'Our revenue', align: 'right', sort: (r) => r.platformRevenuePaise, cell: (r) => compactRupees(r.platformRevenuePaise) },
    { key: 'accept', header: 'Acceptance', sort: (r) => r.acceptanceRate, cell: (r) => <RateCell value={r.acceptanceRate} warnBelow={0.85} label={`${r.name} acceptance`} /> },
    { key: 'lost', header: 'Lost', align: 'right', sort: (r) => r.cancellationRate, cell: (r) => <span className={clsx(r.cancellationRate > 0.15 && 'font-semibold text-danger')}>{pct(r.cancellationRate)}</span> },
    { key: 'acceptTime', header: 'Accepts in', align: 'right', sort: (r) => r.acceptP50Seconds, cell: (r) => (r.acceptP50Seconds === null ? '—' : r.acceptP50Seconds < 90 ? `${r.acceptP50Seconds}s` : `${Math.round(r.acceptP50Seconds / 6) / 10} min`) },
    { key: 'prep', header: 'Prep', align: 'right', sort: (r) => r.prepP50Minutes, cell: (r) => mins(r.prepP50Minutes) },
    { key: 'overrun', header: 'Prep overrun', align: 'right', sort: (r) => r.prepOverrunRate, cell: (r) => <span className={clsx(r.prepOverrunRate > 0.4 && 'font-semibold text-warning')}>{pct(r.prepOverrunRate, 0)}</span> },
    { key: 'rating', header: 'Rating', sort: (r) => r.rating, cell: (r) => <Rating rating={r.rating} n={r.ratings} /> },
  ];
  return <ScoreTable title="Restaurant scorecard" noun="restaurant" rows={rows} cols={cols} defaultSort="orders" />;
}

function RiderTable({ rows }: { rows: PartnerAnalyticsDtoRidersItem[] }) {
  const cols: Col<PartnerAnalyticsDtoRidersItem>[] = [
    { key: 'name', header: 'Rider', sort: (r) => r.name.toLowerCase(), cell: (r) => (
      <div className="min-w-36">
        <div className="font-semibold">{r.name}</div>
        <div className="text-xs capitalize text-muted">{humanize(r.vehicleType)}</div>
        <Flags flags={r.flags} />
      </div>
    ) },
    { key: 'deliveries', header: 'Deliveries', align: 'right', sort: (r) => r.deliveries, cell: (r) => r.deliveries.toLocaleString('en-IN') },
    { key: 'earnings', header: 'Earned', align: 'right', sort: (r) => r.earningsPaise, cell: (r) => compactRupees(r.earningsPaise) },
    { key: 'perDelivery', header: 'Per delivery', align: 'right', sort: (r) => (r.deliveries ? r.earningsPaise / r.deliveries : null), cell: (r) => (r.deliveries ? compactRupees(r.earningsPaise / r.deliveries) : '—') },
    { key: 'offers', header: 'Offer acceptance', sort: (r) => r.offerAcceptanceRate, cell: (r) => <RateCell value={r.offerAcceptanceRate} warnBelow={0.5} label={`${r.name} offer acceptance`} /> },
    { key: 'ride', header: 'Ride', align: 'right', sort: (r) => r.rideP50Minutes, cell: (r) => mins(r.rideP50Minutes) },
    { key: 'onTime', header: 'On time', sort: (r) => r.onTimeRate, cell: (r) => <RateCell value={r.onTimeRate} warnBelow={0.7} label={`${r.name} on time`} /> },
    { key: 'rating', header: 'Rating', sort: (r) => r.rating, cell: (r) => <Rating rating={r.rating} n={r.ratings} /> },
  ];
  return <ScoreTable title="Rider scorecard" noun="rider" rows={rows} cols={cols} defaultSort="deliveries" />;
}
