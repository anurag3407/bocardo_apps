'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, DataTable, ErrorNote, Input, Modal, PageHeader, RoleGate, Tabs, Textarea } from '@/components/ui';
import { adminPlatformUpdateTicket, useAdminPlatformTickets } from '@/core/api/generated/admin/admin';
import type { AdminPlatformTicketsStatus, SupportTicket } from '@/core/api/generated/model';
import { can } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { useAction } from '@/features/common/use-action';
import { formatDateTime, formatPaise, humanize, statusTone } from '@/lib/format';

export function TicketsView() {
  const { role } = useAdmin();
  const canResolve = can(role, 'support');
  const [status, setStatus] = useState<AdminPlatformTicketsStatus>('open');
  const [limit, setLimit] = useState(50);
  const [resolving, setResolving] = useState<{ ticket: SupportTicket; withRefund: boolean } | null>(null);
  const [refundRupees, setRefundRupees] = useState('');
  const [resolution, setResolution] = useState('');

  const tickets = useAdminPlatformTickets({ status, limit });
  const update = useAction(
    (a: { id: string; body: Parameters<typeof adminPlatformUpdateTicket>[1] }) => adminPlatformUpdateTicket(a.id, a.body),
    { successMessage: 'Ticket updated' },
  );

  const openResolve = (ticket: SupportTicket, withRefund: boolean) => {
    setResolving({ ticket, withRefund });
    setRefundRupees('');
    setResolution('');
  };

  return (
    <RoleGate allowed={['support', 'ops']}>
      <PageHeader title="Support tickets" />
      <Tabs
        value={status}
        onChange={(s) => {
          setStatus(s);
          setLimit(50);
        }}
        tabs={[
          { key: 'open', label: 'Open' },
          { key: 'in_progress', label: 'In progress' },
          { key: 'resolved', label: 'Resolved' },
          { key: 'closed', label: 'Closed' },
        ]}
      />
      <ErrorNote error={tickets.error} />
      <DataTable
        rows={tickets.data?.items}
        loading={tickets.isLoading}
        rowKey={(t) => t.id}
        onLoadMore={tickets.data?.nextCursor && limit < 100 ? () => setLimit((l) => Math.min(100, l + 50)) : undefined}
        columns={[
          { header: 'Opened', cell: (t) => formatDateTime(t.createdAt) },
          { header: 'From', cell: (t) => <Badge>{t.app}</Badge> },
          {
            header: 'Issue',
            cell: (t) => (
              <>
                <div className="font-semibold">{humanize(t.category)}</div>
                <div className="max-w-md text-xs text-muted">{t.description}</div>
              </>
            ),
          },
          {
            header: 'Order',
            cell: (t) =>
              t.orderId ? (
                <Link className="font-semibold text-brand-text hover:underline" href={`/orders/${t.orderId}`}>
                  view
                </Link>
              ) : (
                '—'
              ),
          },
          {
            header: 'Status',
            cell: (t) => (
              <div className="flex flex-col gap-1">
                <Badge tone={statusTone(t.status)}>{humanize(t.status)}</Badge>
                {t.refundPaise ? <span className="text-xs">refunded {formatPaise(t.refundPaise)}</span> : null}
              </div>
            ),
          },
          {
            header: canResolve ? 'Actions' : 'Resolution',
            cell: (t) =>
              t.status === 'open' || t.status === 'in_progress' ? (
                canResolve ? (
                  <div className="flex flex-wrap gap-1">
                    {t.status === 'open' ? (
                      <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => update.mutate({ id: t.id, body: { status: 'in_progress', assignToMe: true } })}>
                        Take
                      </Button>
                    ) : null}
                    <Button variant="secondary" className="h-7 px-2 text-xs" onClick={() => openResolve(t, false)}>
                      Resolve
                    </Button>
                    {t.orderId ? (
                      <Button className="h-7 px-2 text-xs" onClick={() => openResolve(t, true)}>
                        Refund &amp; resolve
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-xs text-muted">Support role required</span>
                )
              ) : (
                <span className="text-xs text-muted">{t.resolution}</span>
              ),
          },
        ]}
      />

      <Modal
        open={!!resolving}
        onClose={() => setResolving(null)}
        title={resolving?.withRefund ? 'Refund & resolve ticket' : 'Resolve ticket'}
        subtitle={resolving ? `${humanize(resolving.ticket.category)} · ${resolving.ticket.app}` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setResolving(null)} disabled={update.isPending}>
              Cancel
            </Button>
            <Button
              loading={update.isPending}
              disabled={!resolution.trim() || (!!resolving?.withRefund && (!Number(refundRupees) || Number(refundRupees) <= 0))}
              onClick={() => {
                if (!resolving) return;
                update.mutate(
                  {
                    id: resolving.ticket.id,
                    body: {
                      status: 'resolved',
                      resolution: resolution.trim(),
                      ...(resolving.withRefund ? { refundPaise: Math.round(Number(refundRupees) * 100) } : {}),
                    },
                  },
                  { onSuccess: () => setResolving(null) },
                );
              }}
            >
              {resolving?.withRefund ? 'Issue refund & resolve' : 'Mark resolved'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {resolving?.withRefund ? (
            <Input
              label="Refund amount (₹)"
              type="number"
              min="1"
              step="0.01"
              value={refundRupees}
              onChange={(e) => setRefundRupees(e.target.value)}
              autoFocus
            />
          ) : null}
          <Textarea
            label="Resolution note (sent to the user)"
            rows={3}
            placeholder="Explain how the issue was resolved..."
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
          />
        </div>
      </Modal>
    </RoleGate>
  );
}
