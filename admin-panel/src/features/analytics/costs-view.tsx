'use client';

import clsx from 'clsx';
import { ArrowRight, ArrowUpRight, BadgeIndianRupee, CheckCircle2, CircleHelp, Clock3, ReceiptText, RefreshCw, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card } from '@/components/ui';
import { ChartSkeleton } from '@/components/ui/charts';
import type { AnalyticsDto } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { formatPaise, pct } from '@/lib/format';
import { costSummary, perDelivery } from './cost-model';
import { asOf, ReportNotice, useSalesReport } from './report-state';
import { useAnalyticsScope } from './scope';

const money = (v: number | null) => v === null ? '—' : v < 0 ? `−${formatPaise(-v)}` : formatPaise(v);
const count = (n: number) => n.toLocaleString('en-IN');

export function CostsView() {
  const { params } = useAnalyticsScope();
  const { query, data, period } = useSalesReport(params);
  return (
    <div className="space-y-5">
      <ReportNotice offline={query.isPaused} error={query.error} cached={!!data} retry={() => void query.refetch()} />
      {data ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight">Costs & refunds</h2>
              <p className="mt-1 text-sm text-muted">Orders created {period} · {data.asOf ? `Through ${asOf(data.asOf)}` : 'Today is still in progress'}</p>
            </div>
            <Button variant="ghost" onClick={() => void query.refetch()} loading={query.isFetching}>
              <RefreshCw className="size-4" aria-hidden /> Refresh
            </Button>
          </div>
          <CostReport key={`${params.cityId}:${params.days}`} report={data} />
        </>
      ) : query.isLoading ? <div role="status"><span className="sr-only">Loading costs</span><ChartSkeleton height={320} /></div> : null}
    </div>
  );
}

// Compact version for the home screen. Reuses that screen's report, never an extra request.
export function CostPreview({ report }: { report: AnalyticsDto }) {
  const c = costSummary(report);
  return (
    <Link href="/analytics/costs" className="group flex min-w-0 flex-col rounded-3xl border border-border bg-surface p-5 shadow-card transition hover:border-brand">
      <div className="mb-5 flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-extrabold"><span className="grid size-9 place-items-center rounded-xl bg-tangerine text-ink"><ReceiptText className="size-5" aria-hidden /></span> Costs & refunds</span>
        <ArrowUpRight className="size-5 text-muted transition group-hover:text-brand-text" aria-hidden />
      </div>
      <span className="text-sm text-muted">Sales after refunds</span>
      <span className="mb-3 break-words text-3xl font-black tracking-tight tabular-nums">{money(c.net)}</span>
      <dl className="divide-y divide-border">
        <Line label="Refunds on deliveries" value={c.reported?.deliveredRefundPaise ?? null} />
        <Line label="Restaurant & rider shares" value={c.partners} />
        <Line label="Bocardo before refunds" value={c.platform} />
      </dl>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-xs font-semibold">
        <span className={c.covered ? 'text-success' : 'text-muted'}>{c.coverage}</span>
        <span className="inline-flex items-center gap-1 text-brand-text">See breakdown <ArrowRight className="size-4" aria-hidden /></span>
      </div>
    </Link>
  );
}

function Line({ label, value, bold = false, explanation }: { label: string; value: number | null; bold?: boolean; explanation?: string }) {
  return (
    <div className={clsx('flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm', bold && 'font-bold')}>
      <dt className={clsx('min-w-24 flex-1', !bold && 'text-muted')}>{label}{explanation && <span className="mt-0.5 block text-xs font-normal text-muted">{explanation}</span>}</dt>
      <dd className={clsx('font-bold tabular-nums', value !== null && value < 0 && 'text-danger')}>{money(value)}</dd>
    </div>
  );
}

function CostReport({ report }: { report: AnalyticsDto }) {
  const { can } = useAccess();
  const [unit, setUnit] = useState(false);
  const c = costSummary(report);
  const { revenue: r, totals: t } = report;
  const each = (v: number | null) => unit && t.delivered ? perDelivery(v, t.delivered) : v;
  const gross = c.billMatches ? c.gross : null;
  const refunds = c.reported;
  const figures = [
    { label: 'Before discounts', value: gross, note: 'Items, fees, taxes and tips', bg: 'bg-sky', icon: ReceiptText },
    { label: 'Delivered sales', value: t.gmvPaise, note: 'After discounts, before refunds', bg: 'bg-lime', icon: BadgeIndianRupee },
    { label: 'Sales after refunds', value: c.net, note: 'Only completed refunds on deliveries', bg: 'bg-tangerine', icon: Wallet },
  ];
  const sales = [
    { label: 'Food & items', value: r.itemTotalPaise },
    { label: 'Packaging', value: r.packagingFeePaise },
    { label: 'Delivery fee', value: r.deliveryFeePaise },
    { label: 'Platform fee', value: r.platformFeePaise },
    { label: 'Taxes', value: r.taxPaise },
    { label: 'Tips', value: r.tipPaise },
  ];
  const shares = [
    { label: 'Restaurants', value: r.restaurantEarningsPaise, color: 'bg-viz-1' },
    { label: 'Rider pay without tips', value: c.deliveryPay, color: 'bg-viz-2' },
    { label: 'Rider tips', value: r.tipPaise, color: 'bg-viz-3' },
    { label: 'Taxes', value: r.taxPaise, color: 'bg-subtle' },
    { label: 'Bocardo’s share', value: c.platform, color: 'bg-ink dark:bg-sky' },
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold">{t.delivered ? `${count(t.delivered)} delivered orders` : 'No delivered orders in this period. Other refunds are listed below.'}</p>
        {t.delivered > 0 && (
          <div role="group" aria-label="Show costs by" className="flex rounded-xl border border-border bg-surface p-1 text-sm font-semibold">
            {['Total', 'Per delivery'].map((label, i) => (
              <button key={label} type="button" className={clsx('min-h-9 rounded-lg px-3', unit === !!i ? 'bg-ink text-white dark:bg-sky dark:text-ink' : 'text-muted hover:bg-surface-2')} aria-pressed={unit === !!i} onClick={() => setUnit(!!i)}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {figures.map(({ label, value, note, bg, icon: Icon }) => (
          <section key={label} className={clsx('rounded-3xl p-5 text-ink', bg)}>
            <h3 className="mb-4 flex items-center gap-2 text-sm font-bold"><Icon className="size-5" aria-hidden />{label}</h3>
            <div className="break-words text-[clamp(1.35rem,2.1vw,2rem)] font-black leading-tight tracking-tight tabular-nums">{money(each(value))}</div>
            <p className="mt-1 text-xs font-medium">{value === null ? 'Not enough information' : note}</p>
          </section>
        ))}
      </div>
      {unit && <p className="text-xs text-muted">Averages are rounded to the nearest paise. Refund status below always shows period totals.</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="What customers were charged">
          <dl className="divide-y divide-border">
            {sales.map((entry) => <Line key={entry.label} label={entry.label} value={each(entry.value)} />)}
            <Line label="Discounts" value={each(-r.discountPaise)} explanation="Already taken off the bill." />
            <Line label="Delivered sales" value={each(t.gmvPaise)} bold />
            <Line label="Completed refunds" value={each(refunds ? -refunds.deliveredRefundPaise : null)} />
            <Line label="Sales after refunds" value={each(c.net)} bold />
          </dl>
          {!c.billMatches && <p role="status" className="text-sm text-warning">The bill components don’t match delivered sales. Refresh before using these figures.</p>}
        </Card>
        <Card title="How delivered sales are split">
          <div className={clsx('mb-4 flex items-center gap-2 rounded-xl p-3 text-sm font-semibold', c.covered ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning')}>
            {c.covered ? <CheckCircle2 className="size-4" aria-hidden /> : <Clock3 className="size-4" aria-hidden />}{c.coverage}
          </div>
          {c.covered ? (
            <>
              <ul aria-label="Share of delivered sales before refunds" className="space-y-4">
                {shares.map(({ label, value, color }) => {
                  const share = t.gmvPaise > 0 && value !== null ? value / t.gmvPaise : null;
                  return (
                    <li key={label}>
                      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                        <span>{label} {share !== null && <span className="ml-1 text-xs text-muted">{pct(share)}</span>}</span>
                        <span className={clsx('font-bold tabular-nums', value !== null && value < 0 && 'text-danger')}>{money(each(value))}</span>
                      </div>
                      {share !== null && share >= 0 && <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-2"><div className={clsx('h-full rounded-full', color)} style={{ width: `${Math.min(100, share * 100)}%` }} /></div>}
                    </li>
                  );
                })}
              </ul>
              {c.platform !== null && c.platform < 0 && <p className="mt-4 font-semibold text-danger">Bocardo subsidised these deliveries by {money(each(-c.platform))}{unit ? ' each on average' : ''}.</p>}
              <p className="mt-5 text-xs leading-relaxed text-muted">Before refunds. Rider pay excludes cash collected for an order. Partner shares are earnings, not a record of bank transfers.</p>
            </>
          ) : <p className="text-sm leading-relaxed text-muted">The split appears once each delivery has a matching restaurant, rider, tax and Bocardo amount. An incomplete split is never shown as zero.</p>}
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Refund status" actions={<span className="text-xs text-muted">Period totals</span>}>
          {refunds ? (
            <dl className="divide-y divide-border">
              <Line label="Returned on deliveries" value={refunds.deliveredRefundPaise} />
              <Line label="Returned on other orders" value={refunds.otherRefundPaise} explanation="Not deducted from delivered sales." />
              <Line label="Still processing" value={refunds.pendingRefundPaise} />
              <div className="flex items-center justify-between py-2.5 text-sm">
                <dt>Failed refunds</dt><dd className={clsx('font-bold', refunds.failedRefundCount && 'text-danger')}>{count(refunds.failedRefundCount)}</dd>
              </div>
            </dl>
          ) : <p className="text-sm text-muted">Refund information is unavailable. Sales before refunds are still shown.</p>}
          <p className="mt-3 text-xs leading-relaxed text-muted">Refunds follow their original order date, even if processed later. Pending and failed refunds are not deducted.</p>
        </Card>
        <div className="rounded-3xl bg-ink p-6 text-white">
          <CircleHelp className="mb-4 size-6 text-lime" aria-hidden />
          <h3 className="text-lg font-extrabold">What does Bocardo keep?</h3>
          <p className="mt-2 text-sm leading-relaxed text-white/80">Bocardo’s share is what’s left after restaurant and rider earnings, tips and tax. Discounts are already included. It isn’t profit.</p>
          <p className="mt-3 text-sm leading-relaxed text-white/80">Payment processing fees, operating expenses and who covers refunds aren’t recorded here. Net profit and margin can’t be calculated from this report.</p>
          <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold text-sky">
            {can('payouts.view') && <Link className="inline-flex items-center gap-2" href="/payouts">View payouts <ArrowRight className="size-4" aria-hidden /></Link>}
            {can('orders.view') && <Link className="inline-flex items-center gap-2" href="/orders?status=all">Find an order <ArrowRight className="size-4" aria-hidden /></Link>}
          </div>
        </div>
      </div>
    </div>
  );
}
