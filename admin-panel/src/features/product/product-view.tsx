'use client';

import { Activity, ExternalLink, MousePointerClick, RefreshCw, ShieldCheck, Users, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, DataTable, ErrorNote, PageHeader, RoleGate, Stat, StatSkeleton, Tabs } from '@/components/ui';
import { BarChart, RankBars } from '@/components/ui/charts';
import { adminDataProductAnalytics, getAdminDataProductAnalyticsQueryKey, useAdminDataProductAnalytics } from '@/core/api/generated/admin/admin';
import type { ProductAnalyticsDto } from '@/core/api/generated/model';
import { SetupNote } from '@/features/common/setup-note';
import { useQueryClient } from '@tanstack/react-query';

type Range = '1' | '7' | '14' | '30' | '90';
const APPS = ['all', 'customer', 'restaurant', 'rider', 'admin'] as const;
type AppKey = (typeof APPS)[number];
const n = (v: number) => v.toLocaleString('en-IN');
const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');

/** Product usage from PostHog: who uses which app, what they do, and where the funnel leaks. */
export function ProductView() {
  const [range, setRange] = useState<Range>('7');
  const [app, setApp] = useState<AppKey>('all');
  const qc = useQueryClient();
  const params = { days: Number(range) as 1 | 7 | 14 | 30 | 90 };
  const q = useAdminDataProductAnalytics(params, { query: { staleTime: 120_000 } });
  const [refreshing, setRefreshing] = useState(false);
  const d = q.data;

  const refresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await adminDataProductAnalytics({ ...params, refresh: 'true' });
      qc.setQueryData(getAdminDataProductAnalyticsQueryKey(params), fresh);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <RoleGate permission="analytics.view">
      <PageHeader
        title="Product usage"
        subtitle="How people use the customer, restaurant, rider and console apps (PostHog)"
        actions={
          <div className="flex items-center gap-2">
            {d?.posthogUrl ? (
              <a href={d.posthogUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-semibold hover:bg-surface-2">
                Open PostHog <ExternalLink className="size-3.5" />
              </a>
            ) : null}
            <Button variant="ghost" onClick={refresh} loading={refreshing} disabled={!d?.configured}>
              <RefreshCw className="size-4" /> Refresh
            </Button>
          </div>
        }
      />
      <Tabs<Range>
        value={range}
        onChange={setRange}
        tabs={[
          { key: '1', label: 'Today' },
          { key: '7', label: '7 days' },
          { key: '14', label: '14 days' },
          { key: '30', label: '30 days' },
          { key: '90', label: '90 days' },
        ]}
      />
      <ErrorNote error={q.error} />
      {!d ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <StatSkeleton key={i} />)}</div>
      ) : !d.configured ? (
        <div className="flex flex-col gap-6">
          <SetupNote title="Connect PostHog to see product usage">
            <p>
              The apps send events once <code>NEXT_PUBLIC_POSTHOG_KEY</code> / <code>EXPO_PUBLIC_POSTHOG_KEY</code> are set. To read them
              back here, add a PostHog personal API key with <code>query:read</code> as <code>POSTHOG_PERSONAL_API_KEY</code> and the numeric
              project id as <code>POSTHOG_PROJECT_ID</code> to the API environment.
            </p>
          </SetupNote>
          <ConsentCard consent={d.consent} />
        </div>
      ) : (
        <ProductBody d={d} app={app} setApp={setApp} />
      )}
    </RoleGate>
  );
}

function ProductBody({ d, app, setApp }: { d: ProductAnalyticsDto; app: AppKey; setApp: (a: AppKey) => void }) {
  const daily = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const r of d.dailyActive) if (app === 'all' || r.app === app) byDate.set(r.date, (byDate.get(r.date) ?? 0) + r.users);
    return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, users]) => ({ label: shortDate(date), value: users }));
  }, [d.dailyActive, app]);
  const appTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of d.platforms) m.set(r.app, (m.get(r.app) ?? 0) + r.users);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [d.platforms]);
  const screens = d.topScreens.filter((s) => app === 'all' || s.app === app).slice(0, 12);
  const first = d.funnel[0]?.users ?? 0;
  const every = daily.length > 30 ? 10 : daily.length > 14 ? 4 : 1;

  return (
    <div className="flex flex-col gap-6">
      {d.errors.length ? (
        <p className="rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">Some sections could not load: {d.errors.join(' · ')}</p>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active right now" icon={<Zap />} value={n(d.totals.activeNow)} hint="seen in the last 30 minutes" />
        <Stat label="People" icon={<Users />} value={n(d.totals.users)} hint={`in the last ${d.days === 1 ? 'day' : `${d.days} days`}`} />
        <Stat label="Sessions" icon={<Activity />} value={n(d.totals.sessions)} />
        <Stat label="Events" icon={<MousePointerClick />} value={n(d.totals.events)} />
      </div>

      <Card
        title="Daily active people"
        actions={
          <select aria-label="App" value={app} onChange={(e) => setApp(e.target.value as AppKey)} className="h-8 rounded-lg border border-border bg-surface px-2 text-sm">
            {APPS.map((a) => <option key={a} value={a}>{a === 'all' ? 'All apps' : a}</option>)}
          </select>
        }>
        {daily.length ? <BarChart data={daily} labelEvery={every} ariaLabel="Daily active people" /> : <p className="py-8 text-center text-sm text-muted">No events in this period yet</p>}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Customer purchase funnel">
          {d.funnel.length ? (
            <ol className="flex flex-col gap-3">
              {d.funnel.map((s, i) => (
                <li key={s.step}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-semibold">{i + 1}. {s.step.replaceAll('_', ' ')}</span>
                    <span className="tabular-nums">
                      {n(s.users)} <span className="text-xs text-muted">{i ? pct(s.users, d.funnel[i - 1].users) + ' of previous' : ''}</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full rounded-full bg-brand dark:bg-sky" style={{ width: `${first ? (s.users / first) * 100 : 0}%` }} />
                  </div>
                </li>
              ))}
              <li className="pt-1 text-xs text-muted">Overall conversion {pct(d.funnel.at(-1)?.users ?? 0, first)} · within one day</li>
            </ol>
          ) : (
            <p className="py-6 text-center text-sm text-muted">No funnel data yet</p>
          )}
        </Card>
        <Card title="People by app">
          <RankBars rows={appTotals.map(([label, value]) => ({ label, value }))} />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Top screens">
          <RankBars rows={screens.map((s) => ({ label: s.screen, sub: `${s.app} · ${n(s.users)} people`, value: s.views }))} />
        </Card>
        <Card title="Top events">
          <RankBars rows={d.topEvents.slice(0, 12).map((e) => ({ label: e.event, sub: `${n(e.users)} people`, value: e.count }))} />
        </Card>
      </div>

      <DataTable
        rows={d.platforms}
        rowKey={(r) => `${r.app}-${r.os}-${r.appVersion}`}
        empty="No devices yet"
        columns={[
          { header: 'App', cell: (r) => <Badge tone="brand">{r.app}</Badge> },
          { header: 'OS / browser', cell: (r) => r.os },
          { header: 'Version', cell: (r) => <span className="font-mono text-xs">{r.appVersion}</span> },
          { header: 'People', className: 'text-right', cell: (r) => <span className="tabular-nums">{n(r.users)}</span> },
        ]}
      />
      <ConsentCard consent={d.consent} />
    </div>
  );
}

function ConsentCard({ consent }: { consent: ProductAnalyticsDto['consent'] }) {
  return (
    <Card title={<span className="inline-flex items-center gap-2"><ShieldCheck className="size-4" /> Analytics consent</span>}>
      {consent.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {consent.map((c) => (
            <div key={c.app} className="rounded-xl border border-border p-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">{c.app}</div>
              <div className="mt-1 text-xl font-extrabold tabular-nums">{pct(c.granted, c.granted + c.declined)}</div>
              <div className="text-xs text-muted">{n(c.granted)} opted in · {n(c.declined)} declined</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="py-4 text-center text-sm text-muted">No consent answers recorded in this period</p>
      )}
      <p className="mt-3 text-xs text-muted">Only people who opt in are tracked individually; orders and payments are still counted anonymously.</p>
    </Card>
  );
}
