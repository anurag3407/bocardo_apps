'use client';

import clsx from 'clsx';
import { CircleAlert, CircleCheck, Info, Lightbulb, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore, type ReactNode } from 'react';
import type { Insight } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { useCityScope } from '@/features/common/city-picker';

// ── Date range, shared by every analytics tab and the overview ─────────────

export type Range = 7 | 14 | 30 | 90;
export const RANGES: Range[] = [7, 14, 30, 90];
const KEY = 'bocardo.console.range';
let sessionRange: Range | undefined;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const read = (): Range => {
  if (sessionRange) return sessionRange;
  try {
    const v = Number(localStorage.getItem(KEY));
    return (RANGES as number[]).includes(v) ? (v as Range) : 14;
  } catch {
    return 14;
  }
};
const write = (r: Range) => {
  sessionRange = r;
  try {
    localStorage.setItem(KEY, String(r));
  } catch {}
  listeners.forEach((l) => l());
};

/** Range + city for analytics queries, remembered per browser. */
export function useAnalyticsScope() {
  const days = useSyncExternalStore(subscribe, read, () => 14 as Range);
  const { cityId, picker } = useCityScope();
  return { days, setDays: write, cityId, cityPicker: picker, params: { cityId, days } };
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="inline-flex h-10 items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5 shadow-card" role="group" aria-label="Date range">
      {RANGES.map((r) => (
        <button
          key={r}
          type="button"
          aria-label={`Last ${r} days`}
          aria-pressed={value === r}
          onClick={() => onChange(r)}
          className={clsx('h-full rounded-md px-2.5 text-xs font-semibold transition', value === r ? 'bg-ink text-white dark:bg-brand' : 'text-muted hover:bg-surface-2 hover:text-text')}>
          {r}d
        </button>
      ))}
    </div>
  );
}

// ── Sub-navigation ─────────────────────────────────────────────────────────

const TABS = [
  { href: '/analytics', label: 'Sales & growth' },
  { href: '/analytics/costs', label: 'Costs & refunds' },
  { href: '/analytics/operations', label: 'Operations' },
  { href: '/analytics/partners', label: 'Partners' },
  { href: '/analytics/customers', label: 'Customers' },
];

export function AnalyticsNav() {
  const pathname = usePathname();
  return (
    <nav className="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-border px-1" aria-label="Analytics sections">
      {TABS.map((t) => {
        const active = t.href === '/analytics' ? pathname === '/analytics' : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={clsx(
              '-mb-px shrink-0 border-b-2 px-3 pb-2.5 pt-1 text-sm font-semibold transition',
              active ? 'border-brand text-text' : 'border-transparent text-muted hover:border-border hover:text-text',
            )}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function AnalyticsFilters() {
  const { days, setDays, cityPicker } = useAnalyticsScope();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <RangePicker value={days} onChange={setDays} />
      {cityPicker}
    </div>
  );
}

// ── Insights ───────────────────────────────────────────────────────────────

const TONE = {
  bad: { icon: CircleAlert, label: 'Needs attention', cls: 'text-danger bg-danger-soft' },
  warning: { icon: TriangleAlert, label: 'Watch', cls: 'text-warning bg-warning-soft' },
  good: { icon: CircleCheck, label: 'Going well', cls: 'text-success bg-success-soft' },
  info: { icon: Info, label: 'Insight', cls: 'text-brand-text bg-brand-soft' },
} as const;

/** Plain-language callouts computed by the API. Status = icon + label, never color alone. */
export function InsightList({ insights, loading, title = 'What the numbers say', columns = 3 }: { insights?: Insight[]; loading?: boolean; title?: string; columns?: 2 | 3 }) {
  const { can } = useAccess();
  if (!loading && !insights?.length) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-bold tracking-tight">
        <Lightbulb className="size-4 text-sun" aria-hidden />
        {title}
      </h2>
      <div className={clsx('grid gap-3 sm:grid-cols-2', columns === 3 && 'xl:grid-cols-3')}>
        {loading && !insights
          ? Array.from({ length: 3 }, (_, i) => <div key={i} className="h-[88px] animate-pulse rounded-2xl border border-border bg-surface" />)
          : insights!.map((i, idx) => {
              const t = TONE[i.tone];
              const Icon = t.icon;
              const body = (
                <div className="flex h-full gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card transition group-hover:border-brand/40">
                  <span className={clsx('grid size-8 shrink-0 place-items-center rounded-lg', t.cls)}>
                    <Icon className="size-4" aria-hidden />
                    <span className="sr-only">{t.label}</span>
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold leading-snug">{i.title}</div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">{i.detail}</p>
                  </div>
                </div>
              );
              // Some report suggestions point to pages not included in every role.
              const href = i.href;
              const permitted = href && (TABS.some((tab) => tab.href === href) ||
                (href === '/health' && can('errors.view')) ||
                (href.startsWith('/orders?') && can('orders.view')) ||
                (href === '/riders' && can('riders.view')) ||
                (href === '/coupons' && can('coupons.view')));
              return permitted ? (
                <Link key={idx} href={href} className="group block">
                  {body}
                </Link>
              ) : (
                <div key={idx}>{body}</div>
              );
            })}
      </div>
    </section>
  );
}

/** Section heading inside a dashboard. */
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 mt-2 flex items-end justify-between gap-2">
      <h2 className="text-[15px] font-bold tracking-tight">{children}</h2>
      {aside}
    </div>
  );
}
