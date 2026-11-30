'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Badge, Button, DataTable, ErrorNote, Input, PageHeader, PromptModal, RoleGate, Tabs } from '@/components/ui';
import { adminAccountsBlock, useAdminAccountsUsers } from '@/core/api/generated/admin/admin';
import type { AdminUser } from '@/core/api/generated/model';
import { useAction } from '@/features/common/use-action';
import { formatDateTime } from '@/lib/format';

type RoleFilter = 'all' | 'customer' | 'restaurant' | 'rider' | 'admin';

export function UsersView() {
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(50);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [blockTarget, setBlockTarget] = useState<AdminUser | null>(null);

  const users = useAdminAccountsUsers({ q: q.trim() || undefined, limit });
  const block = useAction(
    (a: { id: string; blocked: boolean; reason?: string }) =>
      adminAccountsBlock(a.id, { blocked: a.blocked, reason: a.reason }),
    { successMessage: 'Account status updated' },
  );

  const filtered = useMemo(() => {
    const items = users.data?.items ?? [];
    if (roleFilter === 'all') return items;
    return items.filter((u) => u.roles.includes(roleFilter));
  }, [users.data?.items, roleFilter]);

  return (
    <RoleGate allowed={['ops', 'support']}>
      <PageHeader
        title="Customers & accounts"
        actions={
          <Input
            placeholder="Name, email or phone"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(50);
            }}
          />
        }
      />
      <Tabs
        value={roleFilter}
        onChange={setRoleFilter}
        tabs={[
          { key: 'all', label: 'All' },
          { key: 'customer', label: 'Customers' },
          { key: 'restaurant', label: 'Restaurants' },
          { key: 'rider', label: 'Riders' },
          { key: 'admin', label: 'Admins' },
        ]}
      />
      <ErrorNote error={users.error} />
      <DataTable
        rows={filtered}
        loading={users.isLoading}
        rowKey={(u) => u.id}
        onLoadMore={users.data?.nextCursor && limit < 100 ? () => setLimit((l) => Math.min(100, l + 50)) : undefined}
        columns={[
          {
            header: 'Name',
            cell: (u) => (
              <div className="flex items-center gap-2">
                <span className="font-semibold">{u.fullName ?? '—'}</span>
                {u.isBlocked ? <Badge tone="danger">blocked</Badge> : null}
              </div>
            ),
          },
          {
            header: 'Contact',
            cell: (u) => (
              <span className="text-xs">
                {u.phone ?? ''}
                <br />
                {u.email ?? ''}
              </span>
            ),
          },
          {
            header: 'Roles',
            cell: (u) => (
              <div className="flex flex-wrap gap-1">
                {u.roles.map((r) => (
                  <Badge key={r}>{r}</Badge>
                ))}
                {u.adminRole ? <Badge tone="brand">{u.adminRole}</Badge> : null}
              </div>
            ),
          },
          {
            header: 'Orders',
            cell: (u) =>
              u.orderCount > 0 && u.phone ? (
                <Link href={`/orders?status=all&q=${encodeURIComponent(u.phone)}`} className="font-semibold text-brand-text hover:underline">
                  {u.orderCount}
                </Link>
              ) : (
                u.orderCount
              ),
          },
          { header: 'Joined', cell: (u) => formatDateTime(u.createdAt) },
          {
            header: 'Actions',
            cell: (u) =>
              u.isBlocked ? (
                <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => block.mutate({ id: u.id, blocked: false })}>
                  Unblock
                </Button>
              ) : (
                <Button variant="danger" className="h-7 px-2 text-xs" onClick={() => setBlockTarget(u)}>
                  Block
                </Button>
              ),
          },
        ]}
      />

      <PromptModal
        open={!!blockTarget}
        onClose={() => setBlockTarget(null)}
        title={`Block ${blockTarget?.fullName ?? blockTarget?.phone ?? 'account'}`}
        label="Reason for blocking (fraud, abuse…)"
        placeholder="e.g. Repeated COD refusal / fraud"
        minLength={3}
        variant="danger"
        confirmLabel="Block account"
        loading={block.isPending}
        onSubmit={(reason) => {
          if (!blockTarget) return;
          block.mutate(
            { id: blockTarget.id, blocked: true, reason },
            { onSuccess: () => setBlockTarget(null) },
          );
        }}
      />
    </RoleGate>
  );
}
