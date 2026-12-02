'use client';

import clsx from 'clsx';
import { Bike, CheckCircle2, Clock, FileCheck2, LifeBuoy, RefreshCw, RotateCcw, Store, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, ErrorNote, PageHeader, RoleGate, Stat, StatSkeleton, Tabs } from '@/components/ui';
import {
  adminAccountsRestaurant,
  adminAccountsRider,
  adminAccountsSetRestaurantStatus,
  adminAccountsSetRiderKyc,
  useAdminInsightsApprovals,
} from '@/core/api/generated/admin/admin';
import type { AdminRestaurant, AdminRider, ApprovalItem } from '@/core/api/generated/model';
import { useAccess } from '@/core/auth/use-access';
import { useCityScope } from '@/features/common/city-picker';
import { useAction } from '@/features/common/use-action';
import { RestaurantReviewModal } from '@/features/restaurants/restaurant-review-modal';
import { RiderReviewModal } from '@/features/riders/rider-review-modal';
import { formatDateTime } from '@/lib/format';

type Filter = 'all' | 'restaurant' | 'rider';

const waited = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;

/** One FIFO queue of partner applications, worked against a review SLA. */
export function ApprovalsView() {
  const { can } = useAccess();
  const { cityId, picker } = useCityScope();
  const [filter, setFilter] = useState<Filter>('all');
  const approvals = useAdminInsightsApprovals(
    { cityId, kind: filter === 'all' ? undefined : filter },
    { query: { refetchInterval: 30_000 } },
  );
  const [restaurant, setRestaurant] = useState<AdminRestaurant | null>(null);
  const [rider, setRider] = useState<AdminRider | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const restaurantStatus = useAction(
    (a: { id: string; status: 'active' | 'suspended' | 'rejected'; reason?: string }) =>
      adminAccountsSetRestaurantStatus(a.id, { status: a.status, reason: a.reason }),
    { successMessage: 'Restaurant decision saved' },
  );
  const riderKyc = useAction(
    (a: { id: string; status: 'approved' | 'rejected' | 'suspended'; reason?: string }) =>
      adminAccountsSetRiderKyc(a.id, { status: a.status, reason: a.reason }),
    { successMessage: 'Rider decision saved' },
  );

  const open = async (item: ApprovalItem) => {
    setOpening(item.id);
    try {
      if (item.kind === 'restaurant') setRestaurant(await adminAccountsRestaurant(item.id));
      else setRider(await adminAccountsRider(item.id));
    } finally {
      setOpening(null);
    }
  };

  const data = approvals.data;
  const slaMinutes = (data?.slaHours ?? 24) * 60;
  const overdue = data?.items.filter((i) => i.waitingMinutes > slaMinutes).length ?? 0;
  const canReview = (kind: ApprovalItem['kind']) => can(kind === 'restaurant' ? 'restaurants.review' : 'riders.review');

  return (
    <RoleGate permission="approvals.view">
      <PageHeader
        title="Approvals"
        subtitle="Partner applications waiting for a decision, oldest first"
        actions={
          <>
            <Button variant="ghost" onClick={() => approvals.refetch()} loading={approvals.isFetching}>
              <RefreshCw className="size-3.5" /> Refresh
            </Button>
            {picker}
          </>
        }
      />
      <ErrorNote error={approvals.error} />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!data ? (
          Array.from({ length: 4 }, (_, i) => <StatSkeleton key={i} />)
        ) : (
          <>
            <Stat label="Restaurant applications" icon={<Store />} value={data.counts.restaurants} />
            <Stat label="Rider applications" icon={<Bike />} value={data.counts.riders} />
            <Stat
              label={`Over ${data.slaHours} h SLA`}
              icon={<Clock />}
              value={overdue}
              tone={overdue ? 'danger' : 'success'}
              hint={overdue ? 'Review these first' : 'All within SLA'}
            />
            <div className="grid grid-cols-2 gap-3">
              <Link href="/tickets" className="rounded-2xl border border-border bg-surface p-4 shadow-card transition hover:border-brand">
                <LifeBuoy className="mb-1 size-4 text-brand-text" />
                <div className="text-xl font-extrabold tabular-nums">{data.counts.tickets}</div>
                <div className="text-xs text-muted">Open tickets</div>
              </Link>
              <Link href="/payouts" className="rounded-2xl border border-border bg-surface p-4 shadow-card transition hover:border-brand">
                <Wallet className="mb-1 size-4 text-brand-text" />
                <div className="text-xl font-extrabold tabular-nums">{data.counts.payoutsPending}</div>
                <div className="text-xs text-muted">Payouts due</div>
              </Link>
            </div>
          </>
        )}
      </div>

      <Tabs<Filter>
        value={filter}
        onChange={setFilter}
        tabs={[
          { key: 'all', label: 'All' },
          { key: 'restaurant', label: 'Restaurants' },
          { key: 'rider', label: 'Riders' },
        ]}
      />

      {data && !data.items.length ? (
        <Card className="py-14 text-center">
          <div className="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="size-7" />
          </div>
          <h2 className="text-lg font-bold">Inbox zero</h2>
          <p className="text-sm text-muted">No applications are waiting. New ones appear here instantly.</p>
        </Card>
      ) : (
        <div className="grid gap-3">
          {(data?.items ?? []).map((item) => {
            const late = item.waitingMinutes > slaMinutes;
            const docsComplete = item.documentsUploaded >= item.documentsExpected;
            return (
              <div
                key={`${item.kind}-${item.id}`}
                className={clsx(
                  'flex flex-wrap items-center gap-4 rounded-2xl border bg-surface p-4 shadow-card',
                  late ? 'border-danger/40' : 'border-border',
                )}>
                <span
                  className={clsx(
                    'grid size-11 shrink-0 place-items-center rounded-xl',
                    item.kind === 'restaurant' ? 'bg-sun/30 text-ink' : 'bg-lime/40 text-ink',
                  )}>
                  {item.kind === 'restaurant' ? <Store className="size-5" /> : <Bike className="size-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-bold">{item.name}</span>
                    <Badge tone={item.kind === 'restaurant' ? 'warning' : 'brand'}>{item.kind}</Badge>
                    {item.resubmitted ? (
                      <Badge tone="neutral">
                        <RotateCcw className="size-3" /> resubmitted
                      </Badge>
                    ) : null}
                  </div>
                  <div className="truncate text-sm text-muted">{item.subtitle || '—'}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {item.cityName ? <span>{item.cityName}</span> : null}
                    {item.phone ? <span className="tabular-nums">{item.phone}</span> : null}
                    <span>Submitted {formatDateTime(item.submittedAt)}</span>
                    <span className={clsx('inline-flex items-center gap-1', docsComplete ? 'text-success' : 'text-warning')}>
                      <FileCheck2 className="size-3.5" />
                      {item.documentsUploaded}/{item.documentsExpected} documents
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div className={clsx('text-sm font-bold tabular-nums', late ? 'text-danger' : 'text-text')}>{waited(item.waitingMinutes)}</div>
                  <div className="text-[11px] text-muted">waiting</div>
                </div>
                <Button onClick={() => open(item)} loading={opening === item.id} disabled={!canReview(item.kind)} title={canReview(item.kind) ? undefined : 'Your role cannot review this'}>
                  Review
                </Button>
              </div>
            );
          })}
          {!data && approvals.isLoading
            ? Array.from({ length: 3 }, (_, i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface" />)
            : null}
        </div>
      )}

      <RestaurantReviewModal
        restaurant={restaurant}
        onClose={() => setRestaurant(null)}
        onApprove={(id) => restaurantStatus.mutate({ id, status: 'active' }, { onSuccess: () => setRestaurant(null) })}
        onReject={(id, reason) => restaurantStatus.mutate({ id, status: 'rejected', reason }, { onSuccess: () => setRestaurant(null) })}
        onSuspend={(id, reason) => restaurantStatus.mutate({ id, status: 'suspended', reason }, { onSuccess: () => setRestaurant(null) })}
        loading={restaurantStatus.isPending}
      />
      <RiderReviewModal
        rider={rider}
        onClose={() => setRider(null)}
        onApprove={(id) => riderKyc.mutate({ id, status: 'approved' }, { onSuccess: () => setRider(null) })}
        onReject={(id, reason) => riderKyc.mutate({ id, status: 'rejected', reason }, { onSuccess: () => setRider(null) })}
        onSuspend={(id, reason) => riderKyc.mutate({ id, status: 'suspended', reason }, { onSuccess: () => setRider(null) })}
        loading={riderKyc.isPending}
      />
    </RoleGate>
  );
}
