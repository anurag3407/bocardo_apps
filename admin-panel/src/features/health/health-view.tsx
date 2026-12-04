'use client';

import { AlertOctagon, Bug, ExternalLink, HeartPulse, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, DataTable, ErrorNote, Input, PageHeader, RoleGate, Stat, StatSkeleton, Tabs } from '@/components/ui';
import { adminDataAppErrors, getAdminDataAppErrorsQueryKey, useAdminDataAppErrors } from '@/core/api/generated/admin/admin';
import type { AdminDataAppErrorsPeriod, AppErrorIssue } from '@/core/api/generated/model';
import { SetupNote } from '@/features/common/setup-note';
import { formatDateTime } from '@/lib/format';

const LEVEL_TONE: Record<string, 'danger' | 'warning' | 'neutral'> = { fatal: 'danger', error: 'danger', warning: 'warning' };
const n = (v: number) => v.toLocaleString('en-IN');

/** Crashes and errors across the API, console and the three apps (Sentry). */
export function HealthView() {
  const [period, setPeriod] = useState<AdminDataAppErrorsPeriod>('24h');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const params = { period, query };
  const q = useAdminDataAppErrors(params, { query: { staleTime: 60_000 } });
  const d = q.data;

  const refresh = async () => {
    setRefreshing(true);
    try {
      qc.setQueryData(getAdminDataAppErrorsQueryKey(params), await adminDataAppErrors({ ...params, refresh: 'true' }));
    } finally {
      setRefreshing(false);
    }
  };

  const totalEvents = d?.issues.reduce((s, i) => s + i.count, 0) ?? 0;
  const affected = d?.issues.reduce((s, i) => s + i.users, 0) ?? 0;
  const fatal = d?.issues.filter((i) => i.level === 'fatal').length ?? 0;

  return (
    <RoleGate permission="errors.view">
      <PageHeader
        title="App health"
        subtitle="Crashes and errors across the API, console and mobile apps (Sentry)"
        actions={
          <div className="flex items-center gap-2">
            {d?.sentryUrl ? (
              <a href={d.sentryUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-semibold hover:bg-surface-2">
                Open Sentry <ExternalLink className="size-3.5" />
              </a>
            ) : null}
            <Button variant="ghost" onClick={refresh} loading={refreshing} disabled={!d?.configured}>
              <RefreshCw className="size-4" /> Refresh
            </Button>
          </div>
        }
      />
      <Tabs<AdminDataAppErrorsPeriod>
        value={period}
        onChange={setPeriod}
        tabs={[
          { key: '24h', label: '24 hours' },
          { key: '7d', label: '7 days' },
          { key: '14d', label: '14 days' },
        ]}
      />
      <ErrorNote error={q.error} />
      {!d ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <StatSkeleton key={i} />)}</div>
      ) : !d.configured ? (
        <SetupNote title="Connect Sentry to see app health">
          <p>
            Apps report crashes once <code>SENTRY_DSN</code> (API), <code>NEXT_PUBLIC_SENTRY_DSN</code> (console) and{' '}
            <code>EXPO_PUBLIC_SENTRY_DSN</code> (mobile) are set. To list issues here, create a Sentry internal integration or auth token with{' '}
            <code>org:read</code>, <code>project:read</code> and <code>event:read</code>, and set <code>SENTRY_AUTH_TOKEN</code> and{' '}
            <code>SENTRY_ORG</code> on the API.
          </p>
        </SetupNote>
      ) : (
        <div className="flex flex-col gap-6">
          {d.errors.length ? (
            <p className="rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">Some sections could not load: {d.errors.join(' · ')}</p>
          ) : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Open issues" icon={<Bug />} value={n(d.issues.length)} hint={d.issues.length >= 50 ? 'top 50 by frequency' : undefined} />
            <Stat label="Fatal / crashes" icon={<AlertOctagon />} value={n(fatal)} tone={fatal ? 'danger' : undefined} />
            <Stat label="Error events" icon={<HeartPulse />} value={n(totalEvents)} />
            <Stat label="People affected" icon={<Users />} value={n(affected)} hint="summed per issue" />
          </div>

          {d.projects.length ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {d.projects.map((p) => (
                <Card key={p.slug}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-xs text-muted">{p.platform ?? p.slug}</div>
                    </div>
                    <Badge tone={p.openIssues ? 'warning' : 'success'}>{p.openIssues} open</Badge>
                  </div>
                  <div className="mt-3 text-sm">
                    {p.crashFreeSessions != null ? (
                      <>
                        <span className={`text-xl font-extrabold tabular-nums ${p.crashFreeSessions < 0.99 ? 'text-danger' : ''}`}>
                          {(p.crashFreeSessions * 100).toFixed(2)}%
                        </span>{' '}
                        <span className="text-xs text-muted">crash-free · {n(p.sessions)} sessions</span>
                      </>
                    ) : (
                      <span className="text-xs text-muted">No session data (release health)</span>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          ) : null}

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search.trim() || undefined);
            }}>
            <Input placeholder='Sentry search, e.g. "is:unresolved level:fatal" or a message' value={search} onChange={(e) => setSearch(e.target.value)} className="h-10 flex-1" />
            <Button type="submit" variant="ghost">Search</Button>
          </form>

          <DataTable<AppErrorIssue>
            rows={d.issues}
            loading={q.isFetching && !d.issues.length}
            rowKey={(i) => i.id}
            empty="No open issues in this period 🎉"
            onRowClick={(i) => i.permalink && window.open(i.permalink, '_blank', 'noopener')}
            columns={[
              {
                header: 'Issue',
                cell: (i) => (
                  <div className="min-w-0 max-w-xl">
                    <div className="truncate font-semibold">{i.title}</div>
                    <div className="truncate text-xs text-muted">{i.shortId} · {i.culprit ?? '—'}</div>
                  </div>
                ),
              },
              { header: 'App', cell: (i) => <Badge tone="brand">{i.project}</Badge> },
              { header: 'Level', cell: (i) => <Badge tone={LEVEL_TONE[i.level] ?? 'neutral'}>{i.level}</Badge> },
              { header: 'Trend', cell: (i) => <Sparkline values={i.trend} /> },
              { header: 'Events', className: 'text-right', cell: (i) => <span className="tabular-nums">{n(i.count)}</span> },
              { header: 'People', className: 'text-right', cell: (i) => <span className="tabular-nums">{n(i.users)}</span> },
              { header: 'Last seen', cell: (i) => <span className="text-xs text-muted">{formatDateTime(i.lastSeen)}</span> },
            ]}
          />
        </div>
      )}
    </RoleGate>
  );
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="text-xs text-subtle">—</span>;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 80},${22 - (v / max) * 20}`).join(' ');
  return (
    <svg width="80" height="24" viewBox="0 0 80 24" aria-hidden className="text-brand dark:text-sky">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
