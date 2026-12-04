'use client';

import clsx from 'clsx';
import {
  Activity,
  ArrowRight,
  Bike,
  ChevronRight,
  CircleCheck,
  Clock,
  IndianRupee,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Smartphone,
  Store,
  TriangleAlert,
  UserCheck,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore, type ReactNode } from 'react';
import { Button, Card, ErrorNote } from '@/components/ui';
import { Delta, KpiSkeleton, KpiTile, LineChart, Meter } from '@/components/ui/charts';
import { useAdminInsightsAnalytics, useAdminInsightsApprovals, useAdminOpsOverview } from '@/core/api/generated/admin/admin';
import { useHealthReady } from '@/core/api/generated/health/health';
import type { OverviewDto } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { InsightList, RangePicker, useAnalyticsScope } from '@/features/analytics/scope';
import { compactNumber, compactRupees, formatPaise, pct, shortDate, weekdayDate } from '@/lib/format';

/** Time-of-day greeting, read on the client only (the static shell renders the neutral one). */
const noSubscribe = () => () => {};
const greetingNow = () => {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
};

const PIPELINE = [
  { key: 'PAYMENT_PENDING', label: 'Paying' },
  { key: 'PLACED', label: 'Waiting for restaurant' },
  { key: 'ACCEPTED', label: 'Preparing' },
  { key: 'READY', label: 'Ready for pickup' },
  { key: 'PICKED_UP', label: 'On the way' },
] as const;

export function OverviewView() {
  const { days, setDays, params, cityPicker } = useAnalyticsScope();
  const overview = useAdminOpsOverview({ cityId: params.cityId }, { query: { refetchInterval: 15_000 } });
  const health = useHealthReady({ query: { refetchInterval: 30_000 } });
  const { can, claims } = useAccess();
  const trend = useAdminInsightsAnalytics(params, { query: { enabled: can('analytics.view'), staleTime: 5 * 60_000, placeholderData: (p) => p } });
  const o = overview.data;
  const updated = overview.dataUpdatedAt ? new Date(overview.dataUpdatedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : null;
  const greeting = useSyncExternalStore(noSubscribe, greetingNow, () => 'Welcome back');
  const name = claims?.email?.split('@')[0];

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            {greeting}
            {name ? <span className="text-muted">, {name}</span> : null}
          </h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted">
            <span className={clsx('live-dot size-2 rounded-full', overview.isError ? 'bg-danger' : 'bg-success')} aria-hidden />
            {overview.isError ? 'Live data unavailable' : updated ? `Live · updated ${updated}` : 'Connecting…'}
            <span aria-hidden>·</span>
            <span className={clsx('inline-flex items-center gap-1', health.isError && 'font-semibold text-danger')}>
              <Activity className="size-3.5" aria-hidden />
              {health.isError ? 'API degraded' : health.isSuccess ? 'API healthy' : 'Checking API'}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              void overview.refetch();
              void health.refetch();
              void trend.refetch();
            }}
            loading={overview.isFetching}
            aria-label="Refresh overview">
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          {cityPicker}
        </div>
      </div>

      <ErrorNote error={overview.error} />
      {o ? <Attention o={o} apiDown={health.isError} /> : null}

      {o ? (
        <div className="grid gap-4 xl:grid-cols-5">
          <Today o={o} />
          <Pipeline o={o} />
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-5">
          <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface xl:col-span-2" />
          <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface xl:col-span-3" />
        </div>
      )}

      {can('analytics.view') ? (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-[15px] font-bold tracking-tight">Last {days} days</h2>
            <div className="flex items-center gap-3">
              <RangePicker value={days} onChange={setDays} />
              <Link href="/analytics" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline">
                Full analytics <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </div>
          {trend.data ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiTile
                  label="GMV"
                  icon={<IndianRupee />}
                  value={compactRupees(trend.data.totals.gmvPaise)}
                  delta={<Delta current={trend.data.totals.gmvPaise} previous={trend.data.previous.gmvPaise} />}
                  spark={trend.data.daily.map((d) => d.gmvPaise).slice(0, -1)}
                  sparkPrevious={trend.data.previousDaily.map((d) => d.gmvPaise).slice(0, -1)}
                  href="/analytics"
                />
                <KpiTile
                  label="Orders"
                  icon={<ShoppingBag />}
                  value={compactNumber(trend.data.totals.orders)}
                  delta={<Delta current={trend.data.totals.orders} previous={trend.data.previous.orders} />}
                  spark={trend.data.daily.map((d) => d.orders).slice(0, -1)}
                  sparkPrevious={trend.data.previousDaily.map((d) => d.orders).slice(0, -1)}
                  href="/analytics"
                />
                <KpiTile
                  label="Average order value"
                  icon={<IndianRupee />}
                  value={compactRupees(trend.data.totals.aovPaise)}
                  delta={<Delta current={trend.data.totals.aovPaise} previous={trend.data.previous.aovPaise} />}
                  href="/analytics"
                />
                <KpiTile
                  label="Lost orders"
                  icon={<TriangleAlert />}
                  value={pct(trend.data.totals.cancellationRate)}
                  tone={trend.data.totals.cancellationRate > 0.12 ? 'danger' : trend.data.totals.cancellationRate > 0.08 ? 'warning' : undefined}
                  delta={<Delta current={trend.data.totals.cancellationRate} previous={trend.data.previous.cancellationRate} mode="points" goodWhenUp={false} />}
                  href="/analytics/operations"
                />
              </div>
              <div className="grid gap-4 xl:grid-cols-5">
                <Card title="Orders per day" className="xl:col-span-3">
                  <LineChart
                    ariaLabel={`Orders per day, last ${days} days, with the previous period`}
                    labels={trend.data.daily.map((d) => shortDate(d.date))}
                    height={220}
                    partialLast
                    series={[
                      { label: 'This period', values: trend.data.daily.map((d) => d.orders), color: 'viz-1' },
                      { label: 'Previous period', values: trend.data.previousDaily.map((d) => d.orders), color: 'muted', dashed: true },
                    ]}
                    tipTitle={(i) => weekdayDate(trend.data!.daily[i].date)}
                  />
                </Card>
                <div className="xl:col-span-2">
                  <InsightList insights={trend.data.insights.slice(0, 4)} title="Worth knowing" columns={2} />
                </div>
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => <KpiSkeleton key={i} />)}
            </div>
          )}
        </section>
      ) : null}

      {o ? (
        <section>
          <h2 className="mb-3 text-[15px] font-bold tracking-tight">Platform</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile label="OTP SMS sent (1h)" icon={<Smartphone />} value={o.otpSentLastHour} hint="Billed per message" />
            <KpiTile
              label="OTP requests blocked (1h)"
              icon={<ShieldAlert />}
              value={o.otpBlockedLastHour}
              tone={o.otpBlockedLastHour > 50 ? 'danger' : undefined}
              hint="No verified ticket: likely bots or SMS pumping"
            />
            {can('errors.view') ? <KpiTile label="App health" icon={<Activity />} value="Sentry" hint="Crashes and errors across all apps" href="/health" /> : null}
            {can('analytics.view') ? <KpiTile label="Product usage" icon={<Smartphone />} value="PostHog" hint="Screens, funnels and active users" href="/product" /> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Everything that needs a human right now, as one strip. Empty = all clear. */
function Attention({ o, apiDown }: { o: OverviewDto; apiDown: boolean }) {
  const { can } = useAccess();
  // same cached query the sidebar polls; read-only here (the sidebar owns the realtime toasts)
  const counts = useAdminInsightsApprovals({}, { query: { enabled: can('approvals.view'), staleTime: 60_000 } }).data?.counts;
  const items: { icon: ReactNode; label: string; href: string; tone: 'danger' | 'warning' }[] = [];
  if (apiDown) items.push({ icon: <Activity />, label: 'API is not ready', href: '/health', tone: 'danger' });
  if (o.dispatchFailed) items.push({ icon: <TriangleAlert />, label: `${o.dispatchFailed} order${o.dispatchFailed > 1 ? 's' : ''} with no rider`, href: '/orders?status=failed_dispatch', tone: 'danger' });
  const pending = o.pendingRestaurants + o.pendingRiders;
  if (pending && can('approvals.view')) items.push({ icon: <UserCheck />, label: `${pending} application${pending > 1 ? 's' : ''} to review`, href: '/approvals', tone: 'warning' });
  if (o.openTickets && can('tickets.view')) items.push({ icon: <MessageSquareWarning />, label: `${o.openTickets} open ticket${o.openTickets > 1 ? 's' : ''}`, href: '/tickets', tone: 'warning' });
  if (counts?.payoutsPending && can('payouts.view')) items.push({ icon: <Wallet />, label: `${counts.payoutsPending} payout${counts.payoutsPending > 1 ? 's' : ''} pending`, href: '/payouts', tone: 'warning' });
  if (o.otpBlockedLastHour > 50) items.push({ icon: <ShieldAlert />, label: `${o.otpBlockedLastHour} OTP requests blocked`, href: '/settings', tone: 'danger' });

  if (!items.length) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-success/25 bg-success-soft px-4 py-3 text-sm">
        <CircleCheck className="size-4 text-success" aria-hidden />
        <span className="font-semibold text-success">All clear</span>
        <span className="text-muted">Nothing is waiting on you right now.</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" role="list" aria-label="Needs attention">
      <span className="mr-1 text-xs font-bold uppercase tracking-widest text-subtle">Needs attention</span>
      {items.map((i) => (
        <Link
          role="listitem"
          key={i.label}
          href={i.href}
          className={clsx(
            'group inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition [&_svg]:size-3.5',
            i.tone === 'danger' ? 'border-danger/30 bg-danger-soft text-danger hover:border-danger/60' : 'border-warning/30 bg-warning-soft text-warning hover:border-warning/60',
          )}>
          {i.icon}
          {i.label}
          <ChevronRight className="opacity-60 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ))}
    </div>
  );
}

function Today({ o }: { o: OverviewDto }) {
  const lostRate = o.ordersToday ? o.cancelledToday / o.ordersToday : 0;
  return (
    <section className="relative overflow-hidden rounded-2xl bg-ink p-6 text-white shadow-card xl:col-span-2">
      <div className="pointer-events-none absolute -right-16 -top-16 size-56 rounded-full bg-sky/15" aria-hidden />
      <div className="pointer-events-none absolute -bottom-20 right-10 size-40 rounded-full bg-lime/10" aria-hidden />
      <div className="relative">
        <div className="text-xs font-bold uppercase tracking-widest text-sky">Today so far</div>
        <div className="mt-2 text-5xl font-extrabold tracking-tight">{formatPaise(Math.round(o.gmvTodayPaise / 100) * 100)}</div>
        <div className="mt-1 text-sm text-white/60">delivered GMV</div>
        <dl className="mt-6 grid grid-cols-3 gap-4 border-t border-white/10 pt-4">
          <Link href="/orders" className="group">
            <dt className="text-xs text-white/55">Orders</dt>
            <dd className="text-xl font-bold group-hover:text-sky">{o.ordersToday}</dd>
          </Link>
          <div>
            <dt className="text-xs text-white/55">Delivered</dt>
            <dd className="text-xl font-bold">{o.deliveredToday}</dd>
          </div>
          <div>
            <dt className="text-xs text-white/55">Lost</dt>
            <dd className={clsx('text-xl font-bold', lostRate > 0.1 && 'text-[#ff8a92]')}>
              {o.cancelledToday} <span className="text-xs font-semibold text-white/50">{o.ordersToday ? pct(lostRate, 0) : ''}</span>
            </dd>
          </div>
        </dl>
        <div className="mt-4 flex items-center gap-2 text-sm text-white/70">
          <Clock className="size-4 text-sky" aria-hidden />
          {o.avgDeliveryMinutesToday ? `${o.avgDeliveryMinutesToday} min average delivery today` : 'No deliveries yet today'}
        </div>
      </div>
    </section>
  );
}

function Pipeline({ o }: { o: OverviewDto }) {
  const active = PIPELINE.reduce((a, s) => a + (o.activeByStatus[s.key] ?? 0), 0);
  const utilisation = o.ridersOnline ? o.ridersBusy / o.ridersOnline : 0;
  return (
    <Card
      className="xl:col-span-3"
      title={
        <span className="flex items-center gap-2">
          Live orders <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-text">{active} active</span>
        </span>
      }
      actions={
        <Link href="/live" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline">
          Live map <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      }>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {PIPELINE.map((s, i) => {
          const n = o.activeByStatus[s.key] ?? 0;
          return (
            <li key={s.key} className="relative">
              <Link href="/orders?status=active" className={clsx('flex h-full flex-col rounded-xl border p-3 transition hover:border-brand/40', n ? 'border-border bg-surface' : 'border-dashed border-border bg-surface-2/50')}>
                <span className="text-[11px] font-semibold leading-tight text-muted">{s.label}</span>
                <span className={clsx('mt-1 text-2xl font-extrabold', !n && 'text-subtle')}>{n}</span>
              </Link>
              {i < PIPELINE.length - 1 ? <ChevronRight className="absolute -right-2.5 top-1/2 z-10 hidden size-4 -translate-y-1/2 text-subtle sm:block" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
        <Link href="/riders" className="group">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-semibold"><Bike className="size-4 text-brand-text" aria-hidden />Riders online</span>
            <span className="tabular-nums"><span className="font-bold">{o.ridersOnline}</span> <span className="text-xs text-muted">· {o.ridersBusy} busy</span></span>
          </div>
          <div className="mt-2">
            <Meter value={utilisation} tone={utilisation > 0.85 ? 'danger' : utilisation > 0.7 ? 'warning' : 'brand'} label="Rider utilisation" />
          </div>
          <div className="mt-1 text-xs text-muted">{o.ridersOnline ? `${pct(utilisation, 0)} on a delivery${utilisation > 0.85 ? '. Supply is tight' : ''}` : 'No riders online'}</div>
        </Link>
        <Link href="/restaurants" className="group">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-semibold"><Store className="size-4 text-brand-text" aria-hidden />Restaurants open</span>
            <span className="font-bold tabular-nums">{o.restaurantsOpen}</span>
          </div>
          <div className="mt-2 text-xs text-muted">Accepting orders right now</div>
        </Link>
      </div>
    </Card>
  );
}
