'use client';

import { FileCheck } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, DataTable, ErrorNote, Input, Modal, PageHeader, Select, Tabs } from '@/components/ui';
import { adminAccountsCashDeposit, adminAccountsSetRiderKyc, useAdminAccountsRiders } from '@/core/api/generated/admin/admin';
import type { AdminAccountsRidersKycStatus, AdminRider } from '@/core/api/generated/model';
import { can } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { useAction } from '@/features/common/use-action';
import { formatDateTime, formatPaise, statusTone } from '@/lib/format';
import { RiderReviewModal } from './rider-review-modal';

const TABS: { key: AdminAccountsRidersKycStatus | 'all'; label: string }[] = [
  { key: 'pending', label: 'Pending KYC' },
  { key: 'approved', label: 'Approved' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'all', label: 'All' },
];

export function RidersView() {
  const { role } = useAdmin();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [kyc, setKyc] = useState<AdminAccountsRidersKycStatus | 'all'>(initialQ ? 'all' : 'pending');
  const [onlineFilter, setOnlineFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [q, setQ] = useState(initialQ);
  const [limit, setLimit] = useState(30);
  const [reviewRider, setReviewRider] = useState<AdminRider | null>(null);
  const [depositRider, setDepositRider] = useState<AdminRider | null>(null);
  const [depositRupees, setDepositRupees] = useState('');

  const list = useAdminAccountsRiders(
    {
      kycStatus: kyc === 'all' ? undefined : kyc,
      online: onlineFilter === 'all' ? undefined : onlineFilter === 'online',
      q: q.trim() || undefined,
      limit,
    },
    { query: { refetchInterval: 30_000 } },
  );

  const setKycAction = useAction(
    (a: { id: string; status: 'approved' | 'rejected' | 'suspended'; reason?: string }) =>
      adminAccountsSetRiderKyc(a.id, { status: a.status, reason: a.reason }),
    { successMessage: 'Rider KYC updated' },
  );
  const deposit = useAction(
    (a: { id: string; amountPaise: number }) => adminAccountsCashDeposit(a.id, { amountPaise: a.amountPaise }),
    { successMessage: 'Cash deposit recorded' },
  );

  return (
    <>
      <PageHeader
        title="Riders"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={onlineFilter}
              onChange={(e) => {
                setOnlineFilter(e.target.value as 'all' | 'online' | 'offline');
                setLimit(30);
              }}
              options={[
                { value: 'all', label: 'All duty states' },
                { value: 'online', label: 'Online only' },
                { value: 'offline', label: 'Offline only' },
              ]}
            />
            <Input
              placeholder="Name or phone"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setLimit(30);
              }}
            />
          </div>
        }
      />
      <Tabs
        value={kyc}
        onChange={(k) => {
          setKyc(k);
          setLimit(30);
        }}
        tabs={TABS}
      />
      <ErrorNote error={list.error} />
      <DataTable
        rows={list.data?.items}
        loading={list.isLoading}
        rowKey={(r) => r.id}
        onLoadMore={list.data?.nextCursor && limit < 100 ? () => setLimit((l) => Math.min(100, l + 30)) : undefined}
        columns={[
          {
            header: 'Rider',
            cell: (r) => (
              <>
                <div className="font-semibold">{r.name ?? '—'}</div>
                <div className="text-xs text-muted">{r.phone}</div>
              </>
            ),
          },
          {
            header: 'Vehicle',
            cell: (r) => (
              <span className="text-xs capitalize">
                {r.vehicleType} · {r.vehicleNumber ?? '—'}
                <br />
                DL {r.licenseNumber ?? '—'}
              </span>
            ),
          },
          {
            header: 'Status',
            cell: (r) => (
              <div className="flex flex-col gap-1">
                <Badge tone={statusTone(r.kycStatus)}>{r.kycStatus}</Badge>
                {r.isOnline ? <Badge tone="success">online{r.currentOrderId ? ' · busy' : ''}</Badge> : null}
              </div>
            ),
          },
          {
            header: 'Quality',
            cell: (r) => (
              <span className="text-xs">
                ★ {r.ratingAvg} · accept {Math.round(r.acceptanceRate * 100)}%
                {r.flagsCount ? <span className="text-danger"> · {r.flagsCount} GPS flags</span> : null}
              </span>
            ),
          },
          {
            header: 'Cash in hand',
            cell: (r) => (
              <span className={r.cashInHandPaise >= r.cashLimitPaise ? 'font-semibold text-danger' : ''}>
                {formatPaise(r.cashInHandPaise)}
                <span className="block text-[11px] text-muted">limit {formatPaise(r.cashLimitPaise)}</span>
              </span>
            ),
          },
          { header: 'Last seen', cell: (r) => <span className="text-xs text-muted">{formatDateTime(r.lastSeenAt)}</span> },
          {
            header: 'Actions',
            cell: (r) => (
              <div className="flex flex-wrap gap-1">
                <Button variant="secondary" className="h-7 px-2 text-xs" onClick={() => setReviewRider(r)}>
                  <FileCheck className="size-3.5" />
                  Review KYC
                </Button>
                {can(role, 'ops') && r.kycStatus !== 'approved' ? (
                  <Button className="h-7 px-2 text-xs" onClick={() => setKycAction.mutate({ id: r.id, status: 'approved' })}>
                    Approve
                  </Button>
                ) : null}
                {can(role, 'finance', 'ops') && r.cashInHandPaise > 0 ? (
                  <Button
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setDepositRider(r);
                      setDepositRupees(String(r.cashInHandPaise / 100));
                    }}
                  >
                    Cash deposit
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />

      <RiderReviewModal
        rider={reviewRider}
        onClose={() => setReviewRider(null)}
        onApprove={(id) => {
          setKycAction.mutate({ id, status: 'approved' }, { onSuccess: () => setReviewRider(null) });
        }}
        onReject={(id, reason) => {
          setKycAction.mutate({ id, status: 'rejected', reason }, { onSuccess: () => setReviewRider(null) });
        }}
        onSuspend={(id, reason) => {
          setKycAction.mutate({ id, status: 'suspended', reason }, { onSuccess: () => setReviewRider(null) });
        }}
        loading={setKycAction.isPending}
      />

      <Modal
        open={!!depositRider}
        onClose={() => setDepositRider(null)}
        title={`Record cash deposit · ${depositRider?.name ?? 'Rider'}`}
        subtitle={
          depositRider
            ? `Cash in hand: ${formatPaise(depositRider.cashInHandPaise)} · Limit: ${formatPaise(depositRider.cashLimitPaise)}`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDepositRider(null)} disabled={deposit.isPending}>
              Cancel
            </Button>
            <Button
              loading={deposit.isPending}
              disabled={!Number(depositRupees) || Number(depositRupees) <= 0}
              onClick={() => {
                if (!depositRider) return;
                deposit.mutate(
                  { id: depositRider.id, amountPaise: Math.round(Number(depositRupees) * 100) },
                  { onSuccess: () => setDepositRider(null) },
                );
              }}
            >
              Record deposit
            </Button>
          </>
        }
      >
        <Input
          label="Cash deposited (₹)"
          type="number"
          min="1"
          step="0.01"
          value={depositRupees}
          onChange={(e) => setDepositRupees(e.target.value)}
          autoFocus
        />
      </Modal>
    </>
  );
}
