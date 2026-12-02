'use client';

import { useState } from 'react';
import { Badge, Button, ConfirmModal, DataTable, ErrorNote, PageHeader, PromptModal, RoleGate, Tabs } from '@/components/ui';
import { adminPlatformMarkPaid, adminPlatformRunPayouts, useAdminPlatformPayouts } from '@/core/api/generated/admin/admin';
import type { AdminPlatformPayoutsStatus, Payout } from '@/core/api/generated/model';
import { idempotency, useAction } from '@/features/common/use-action';
import { formatDateTime, formatPaise, statusTone } from '@/lib/format';

export function PayoutsView() {
  const [status, setStatus] = useState<AdminPlatformPayoutsStatus | 'all'>('pending');
  const [limit, setLimit] = useState(50);
  const [confirmRun, setConfirmRun] = useState(false);
  const [payTarget, setPayTarget] = useState<Payout | null>(null);

  const payouts = useAdminPlatformPayouts({ status: status === 'all' ? undefined : status, limit });
  const run = useAction(() => adminPlatformRunPayouts(idempotency()), { successMessage: 'Payout cycle completed' });
  const markPaid = useAction(
    (a: { id: string; providerRef: string }) => adminPlatformMarkPaid(a.id, { providerRef: a.providerRef }),
    { successMessage: 'Payout marked as paid' },
  );

  return (
    <RoleGate permission="payouts.view">
      <PageHeader
        title="Payouts"
        subtitle="Settles restaurant and rider ledger balances. Execute transfers via Razorpay Route / RazorpayX, then mark paid."
        actions={
          <Button loading={run.isPending} onClick={() => setConfirmRun(true)}>
            Run payout cycle
          </Button>
        }
      />
      {run.data ? <p className="mb-3 text-sm text-success">Created {run.data.created} payouts.</p> : null}
      <Tabs
        value={status}
        onChange={(s) => {
          setStatus(s);
          setLimit(50);
        }}
        tabs={[
          { key: 'pending', label: 'Pending' },
          { key: 'processing', label: 'Processing' },
          { key: 'paid', label: 'Paid' },
          { key: 'failed', label: 'Failed' },
          { key: 'all', label: 'All' },
        ]}
      />
      <ErrorNote error={payouts.error} />
      <DataTable
        rows={payouts.data?.items}
        loading={payouts.isLoading}
        rowKey={(p) => p.id}
        onLoadMore={payouts.data?.nextCursor && limit < 100 ? () => setLimit((l) => Math.min(100, l + 50)) : undefined}
        columns={[
          {
            header: 'Payee',
            cell: (p) => (
              <>
                <div className="font-semibold">{p.accountName ?? p.accountId.slice(0, 8)}</div>
                <div className="text-xs text-muted capitalize">{p.accountType}</div>
              </>
            ),
          },
          { header: 'Amount', cell: (p) => <span className="font-semibold">{formatPaise(p.amountPaise)}</span> },
          { header: 'Period end', cell: (p) => formatDateTime(p.periodEnd) },
          { header: 'Status', cell: (p) => <Badge tone={statusTone(p.status)}>{p.status}</Badge> },
          { header: 'Reference', cell: (p) => <span className="font-mono text-xs">{p.providerRef ?? '—'}</span> },
          {
            header: 'Actions',
            cell: (p) =>
              p.status === 'pending' || p.status === 'processing' ? (
                <Button variant="secondary" className="h-7 px-2 text-xs" onClick={() => setPayTarget(p)}>
                  Mark paid
                </Button>
              ) : null,
          },
        ]}
      />

      <ConfirmModal
        open={confirmRun}
        onClose={() => setConfirmRun(false)}
        title="Run payout cycle?"
        message="This will create pending payouts for all positive restaurant and rider ledger balances up to now."
        confirmLabel="Run payout cycle"
        loading={run.isPending}
        onConfirm={() => {
          run.mutate(undefined, { onSuccess: () => setConfirmRun(false) });
        }}
      />

      <PromptModal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        title={`Mark payout paid · ${payTarget ? formatPaise(payTarget.amountPaise) : ''}`}
        label="Bank / RazorpayX transfer reference"
        placeholder="e.g. UTR123456789"
        minLength={3}
        confirmLabel="Mark paid"
        loading={markPaid.isPending}
        onSubmit={(providerRef) => {
          if (!payTarget) return;
          markPaid.mutate(
            { id: payTarget.id, providerRef },
            { onSuccess: () => setPayTarget(null) },
          );
        }}
      />
    </RoleGate>
  );
}
