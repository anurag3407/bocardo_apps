'use client';

import clsx from 'clsx';
import {
  Activity, ArrowRight, ArrowUpRight, Bike, Check, ChevronRight, Clock3, ClipboardCheck, CookingPot,
  CreditCard, Headphones, Hourglass, MapPinned, ReceiptText, RefreshCw, ShieldAlert, ShoppingBag,
  Store, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { Button, Card } from '@/components/ui';
import { ChartSkeleton, Delta, LineChart } from '@/components/ui/charts';
import { useAdminInsightsApprovals, useAdminOpsOverview } from '@/core/api/generated/admin/admin';
import { useHealthReady } from '@/core/api/generated/health/health';
import type { AnalyticsDto, OverviewDto } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { CostPreview } from '@/features/analytics/costs-view';
import { asOf, denied, ReportNotice, useSalesReport } from '@/features/analytics/report-state';
import { InsightList, RangePicker, useAnalyticsScope } from '@/features/analytics/scope';
import { compactNumber, compactRupees, formatPaise, pct, shortDate, weekdayDate } from '@/lib/format';

type Access = ReturnType<typeof useAccess>['can'];

const PIPELINE = [
  { key: 'PAYMENT_PENDING', label: 'Checking out', icon: CreditCard, fill: 'bg-surface-2 text-muted' },
  { key: 'PLACED', label: 'Waiting for kitchen', icon: Hourglass, fill: 'bg-sun text-ink' },
  { key: 'ACCEPTED', label: 'Cooking', icon: CookingPot, fill: 'bg-tangerine text-ink' },
  { key: 'READY', label: 'Ready for pickup', icon: ShoppingBag, fill: 'bg-lime text-ink' },
  { key: 'PICKED_UP', label: 'On the way', icon: Bike, fill: 'bg-sky text-ink' },
] as const;

export function OverviewView() {
  const { days, setDays, params, cityPicker } = useAnalyticsScope();
  const { can } = useAccess();
  const showReports = can('analytics.view');
  const checkHealth = can('errors.view');
  const checkPayouts = can('payouts.view') && can('approvals.view');
  const overview = useAdminOpsOverview({ cityId: params.cityId }, { query: { refetchInterval: 15_000 } });
  const health = useHealthReady({ query: { enabled: checkHealth, refetchInterval: 60_000 } });
  // Share the navigation's existing request. Its payout count is not city filtered.
  const inbox = useAdminInsightsApprovals({}, { query: { enabled: checkPayouts, staleTime: 60_000 } });
  const { query, data, period } = useSalesReport(params, showReports);
  const o = denied(overview.error) ? undefined : overview.data;
  const stale = overview.isError || overview.isPaused;
  const refresh = () => {
    void overview.refetch();
    if (showReports) void query.refetch();
    if (checkHealth) void health.refetch();
    if (checkPayouts) void inbox.refetch();
  };
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight">Today at Bocardo</h1>
          <p className="mt-1.5 flex items-center gap-2 text-sm text-muted">
            <span className={clsx('size-2 rounded-full', stale ? 'bg-warning' : o ? 'live-dot bg-success' : 'bg-subtle')} aria-hidden />
            {o ? `${stale ? 'Last updated' : 'Updated'} ${asOf(overview.dataUpdatedAt)}` : stale ? 'Service figures unavailable' : 'Updating service figures…'}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {cityPicker}
          <Button variant="ghost" onClick={refresh} loading={overview.isFetching || (showReports && query.isFetching)}>
            <RefreshCw className="size-4" aria-hidden /> Refresh
          </Button>
        </div>
      </header>

      <ReportNotice name="service overview" error={overview.error} cached={!!o} retry={refresh} offline={overview.isPaused} />
      {o ? (
        <>
          <div className="grid gap-4 xl:grid-cols-[1.08fr_1fr]">
            <Today o={o} />
            <Attention o={o} can={can} stale={stale} healthError={checkHealth && health.isError}
              payoutCount={checkPayouts && !inbox.isError && !inbox.isPaused ? inbox.data?.counts.payoutsPending : undefined}
              payoutLoading={checkPayouts && inbox.isLoading} />
          </div>
          <Pipeline o={o} can={can} stale={stale} />
        </>
      ) : overview.isLoading ? (
        <div role="status" className="grid gap-4 xl:grid-cols-2">
          <span className="sr-only">Loading today’s orders and tasks</span>
          <ChartSkeleton height={260} /><ChartSkeleton height={260} />
        </div>
      ) : null}

      {showReports && (
        <section className="mt-3 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight">Business performance</h2>
              <p className="mt-1 text-sm text-muted">{period ?? `Last ${days} days`}{data?.asOf ? ` · Through ${asOf(data.asOf)}` : ' · Includes today, IST'}</p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <RangePicker value={days} onChange={setDays} />
              <Link href="/analytics" className="inline-flex items-center gap-1 text-sm font-bold text-brand-text hover:underline">
                All reports <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </div>
          <ReportNotice error={query.error} cached={!!data} offline={query.isPaused} retry={() => void query.refetch()} />
          {data ? <Business report={data} /> : query.isLoading ? (
            <div role="status"><span className="sr-only">Loading performance</span><ChartSkeleton height={260} /></div>
          ) : null}
        </section>
      )}
      {o && (checkHealth || can('config.manage')) && (
        <details className="rounded-2xl border border-border bg-surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold">App & sign-in checks <span className="ml-2 text-xs font-normal text-muted">All cities</span></summary>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-muted">
            {checkHealth && <Link className="inline-flex items-center gap-1 font-semibold text-brand-text" href="/health">App health <ArrowUpRight className="size-4" aria-hidden /></Link>}
            <span>Last hour: {o.otpSentLastHour} sign-in messages sent · {o.otpBlockedLastHour} requests blocked</span>
          </div>
        </details>
      )}
    </div>
  );
}

/** Purpose-drawn takeaway bowl, separate from the unmodified brand mark. */
function Bowl() {
  return (
    <svg aria-hidden viewBox="0 0 140 112" className="pointer-events-none h-auto w-full">
      <g fill="none" strokeLinecap="round" strokeWidth="4">
        <path className="bocardo-steam" stroke="var(--lime)" d="M52 30c-10-10 8-13 1-23M72 29c-9-10 9-14 2-24M90 31c-7-6 7-11 1-19" />
        <path stroke="var(--sky)" d="M8 62h15M17 75h9M8 49h9" />
      </g>
      <ellipse cx="76" cy="100" rx="39" ry="4" fill="#000" opacity=".23" />
      <path fill="var(--sky)" d="M26 53h101a50 50 0 0 1-101 0Z" />
      <path fill="var(--tangerine)" d="M31 53a23 23 0 0 1 42-12 21 21 0 0 1 29 4l14 8Z" />
      <path fill="var(--lime)" d="M83 52c0-22 22-29 39-21-6 18-20 25-39 21Z" />
      <path fill="var(--sun)" d="M55 52a18 18 0 0 1 36 0Z" />
      <path stroke="var(--ink)" strokeWidth="3" fill="white" d="M26 50h101a5 5 0 0 1 0 10H26a5 5 0 0 1 0-10Z" />
      <path stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" d="M58 76h34" />
      <path fill="var(--lime)" d="m119 4 3 9 9 3-9 3-3 9-3-9-9-3 9-3Z" />
    </svg>
  );
}

function Today({ o }: { o: OverviewDto }) {
  const details = [
    { label: 'Orders', value: o.ordersToday, color: 'text-sky' },
    { label: 'Delivered', value: o.deliveredToday, color: 'text-lime' },
    { label: 'Lost', value: o.cancelledToday, color: 'text-tangerine' },
  ];
  return (
    <section className="bocardo-today flex min-w-0 flex-col justify-between gap-5 overflow-hidden rounded-3xl bg-ink p-5 text-white shadow-card sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-sky">Today’s delivered sales</h2>
          <p title={formatPaise(o.gmvTodayPaise)} className="mt-2 break-words text-[clamp(1.75rem,3.25vw,3rem)] font-black leading-tight tracking-tight">
            {o.gmvTodayPaise > 99_999_999 ? compactRupees(o.gmvTodayPaise) : formatPaise(o.gmvTodayPaise)}
          </p>
          <p className="mt-1 text-xs text-white/80">After discounts, before refunds</p>
        </div>
        <div className="w-[28%] max-w-32 shrink-0"><Bowl /></div>
      </div>
      <dl className="grid grid-cols-3 gap-3 border-y border-white/15 py-4">
        {details.map(({ label, value, color }) => (
          <div key={label}>
            <dt className="text-xs font-medium text-white/80">{label}</dt>
            <dd className={clsx('mt-0.5 break-words text-2xl font-extrabold tabular-nums', color)}>{compactNumber(value)}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Clock3 className="size-4 shrink-0 text-lime" aria-hidden />
          {o.avgDeliveryMinutesToday !== null ? `${o.avgDeliveryMinutesToday} min average delivery` : o.deliveredToday ? 'Delivery time unavailable' : 'No deliveries yet today'}
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-white/75">Orders started today, IST. Lost includes cancellations, rejections and missed deliveries.</p>
      </div>
    </section>
  );
}

function Attention({ o, can, stale, healthError, payoutCount, payoutLoading }: {
  o: OverviewDto; can: Access; stale: boolean; healthError: boolean; payoutCount?: number; payoutLoading: boolean;
}) {
  const actions: { icon: LucideIcon; label: string; note: string; href: string; color: string }[] = [];
  if (o.dispatchFailed && can('orders.view')) actions.push({
    icon: Bike, label: `${o.dispatchFailed} ${o.dispatchFailed === 1 ? 'order needs' : 'orders need'} a rider`,
    note: can('orders.reassign') ? 'Choose a rider to get delivery moving.' : 'Check the order and alert operations.', href: '/orders?status=failed_dispatch', color: 'bg-tangerine',
  });
  if (healthError) actions.push({ icon: Activity, label: 'Service check unavailable', note: 'Check for app issues across all cities.', href: '/health', color: 'bg-tangerine' });
  if (o.openTickets && can('tickets.view')) actions.push({ icon: Headphones, label: `${o.openTickets} open support ${o.openTickets === 1 ? 'ticket' : 'tickets'}`, note: 'Customer questions · All cities', href: '/tickets', color: 'bg-sun' });
  const pending = o.pendingRestaurants + o.pendingRiders;
  if (pending && can('approvals.view')) actions.push({
    icon: ClipboardCheck, label: `${pending} partner ${pending === 1 ? 'application' : 'applications'}`,
    note: `Restaurants: ${o.pendingRestaurants} · Riders: ${o.pendingRiders}`, href: '/approvals', color: 'bg-sky',
  });
  if (payoutCount && can('payouts.view')) actions.push({ icon: Wallet, label: `${payoutCount} ${payoutCount === 1 ? 'payout' : 'payouts'} in progress`, note: 'Pending or processing · All cities', href: '/payouts', color: 'bg-lime' });
  if (o.otpBlockedLastHour > 50 && can('config.manage')) actions.push({ icon: ShieldAlert, label: `${o.otpBlockedLastHour} sign-in requests blocked`, note: 'Past hour · All cities', href: '/settings', color: 'bg-tangerine' });
  const payoutsUnknown = can('payouts.view') && payoutCount === undefined;
  return (
    <section className="flex min-w-0 flex-col rounded-3xl border border-border bg-surface p-5 shadow-card sm:p-6">
      <h2 className="mb-3 text-lg font-extrabold tracking-tight">{stale ? 'Last known tasks' : 'Needs attention'}</h2>
      {actions.length ? (
        <ul className="divide-y divide-border">
          {actions.map(({ icon: Icon, label, note, href, color }) => (
            <li key={href}>
              <Link href={href} className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-surface-2">
                <span className={clsx('grid size-10 shrink-0 place-items-center rounded-[14px] text-ink', color)}><Icon className="size-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">{label}</p><p className="mt-0.5 text-xs text-muted">{note}</p>
                </div>
                <ChevronRight className="size-4 text-muted transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : !payoutsUnknown ? (
        <div className="flex flex-1 flex-col items-start justify-center rounded-2xl bg-success-soft p-5">
          <span className="mb-3 grid size-10 place-items-center rounded-full bg-lime text-ink"><Check aria-hidden /></span>
          <p className="font-bold text-success">{stale ? 'No tasks at the last update' : 'You’re caught up'}</p>
          <p className="mt-1 text-sm text-muted">No outstanding tasks for your role in these queues.</p>
          {can('orders.view') && <Link href="/orders" className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-brand-text">View active orders <ArrowRight className="size-4" aria-hidden /></Link>}
        </div>
      ) : null}
      {payoutsUnknown && <p className="mt-3 text-sm text-muted">{payoutLoading ? 'Checking payouts…' : 'Payout status unavailable.'} <Link className="text-brand-text underline" href="/payouts">Open payouts</Link></p>}
    </section>
  );
}

function Pipeline({ o, can, stale }: { o: OverviewDto; can: Access; stale: boolean }) {
  const total = PIPELINE.reduce((count, stage) => count + (o.activeByStatus[stage.key] ?? 0), 0);
  const available = o.ridersOnline - o.ridersBusy;
  return (
    <section className="rounded-3xl border border-border bg-surface p-5 shadow-card">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold tracking-tight">{stale ? 'Active orders' : 'Live orders'} <span className="ml-1 rounded-lg bg-brand-soft px-2 py-1 text-sm text-brand-text">{total}</span></h2>
        <div className="flex flex-wrap gap-4 text-sm font-bold text-brand-text">
          {can('live.view') && <Link href="/live" className="inline-flex items-center gap-1"><MapPinned className="size-4" aria-hidden />Live map</Link>}
          {can('orders.view') && <Link href="/orders?status=active" className="inline-flex items-center gap-1">View orders <ArrowRight className="size-4" aria-hidden /></Link>}
        </div>
      </header>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {PIPELINE.map(({ key, label, icon: Icon, fill }) => (
          <li key={key} className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className={clsx('grid size-8 place-items-center rounded-xl', key === 'PAYMENT_PENDING' ? 'bg-surface text-muted' : fill)}><Icon className="size-[18px]" aria-hidden /></span>
              <span className="text-xl font-extrabold tabular-nums">{compactNumber(o.activeByStatus[key] ?? 0)}</span>
            </div>
            <span className="text-xs font-semibold text-muted">{label}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
        {can('riders.view') && <Link href="/riders" className="inline-flex flex-wrap items-center gap-x-1.5 hover:underline">
          <Bike className="size-4" aria-hidden /><strong className="text-text">{o.ridersOnline} riders online</strong> · {o.ridersBusy} busy · {Math.max(0, available)} free
        </Link>}
        {can('restaurants.view') && <Link href="/restaurants" className="inline-flex items-center gap-1.5 hover:underline">
          <Store className="size-4" aria-hidden /><strong className="text-text">{o.restaurantsOpen}</strong> restaurants open
        </Link>}
      </div>
    </section>
  );
}

function Business({ report: a }: { report: AnalyticsDto }) {
  const t = a.totals;
  const p = a.previous;
  const metrics = [
    { title: 'Delivered sales', icon: ReceiptText, color: 'bg-sky', value: compactRupees(t.gmvPaise), current: t.gmvPaise, previous: p.gmvPaise, href: '/analytics/costs' },
    { title: 'Orders', icon: ShoppingBag, color: 'bg-lime', value: compactNumber(t.orders), current: t.orders, previous: p.orders, href: '/analytics' },
    { title: 'Customers', icon: Users, color: 'bg-sun', value: compactNumber(t.activeCustomers), current: t.activeCustomers, previous: p.activeCustomers, href: '/analytics/customers' },
    { title: 'Orders lost', icon: Hourglass, color: 'bg-tangerine', value: pct(t.orders ? t.cancellationRate : null), current: t.orders ? t.cancellationRate : null, previous: p.orders ? p.cancellationRate : null, href: '/analytics/operations', loss: true },
  ];
  return (
    <>
      {!t.orders && <p className="rounded-xl bg-brand-soft p-4 text-sm text-brand-text">No confirmed orders in this period. Try another city or a longer date range.</p>}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map((m) => (
          <Link key={m.href} href={m.href} className="rounded-2xl border border-border bg-surface p-4 shadow-card transition hover:border-brand">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className={clsx('grid size-8 place-items-center rounded-xl text-ink', m.color)}><m.icon className="size-4" aria-hidden /></span>
              <h3 className="text-sm font-semibold">{m.title}</h3>
            </div>
            <div className="break-words text-2xl font-black tracking-tight">{m.value}</div>
            {m.current !== null && <Delta mode={m.loss ? 'points' : 'percent'} current={m.current} previous={m.previous} goodWhenUp={!m.loss} suffix={`vs prior ${a.days}d`} />}
          </Link>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="Daily orders" actions={<span className="text-xs text-muted">Including today so far</span>}>
          <LineChart
            ariaLabel={`Daily orders over ${a.days} days, compared with the previous period`}
            labels={a.daily.map((d) => shortDate(d.date))}
            height={202}
            partialLast
            series={[
              { label: 'This period', values: a.daily.map((d) => d.orders), color: 'viz-1' },
              { label: 'Previous period', values: a.previousDaily.map((d) => d.orders), color: 'muted', dashed: true },
            ]}
            tipTitle={(i) => weekdayDate(a.daily[i].date)}
          />
          <p className="mt-3 text-xs text-muted">Each period ends at the same hour in India. Failed and pending payments are excluded.</p>
        </Card>
        <CostPreview report={a} />
      </div>
      <InsightList insights={a.insights.slice(0, 3)} title="What changed" />
    </>
  );
}
