'use client';

import { useState } from 'react';
import { DataTable, ErrorNote, Input, Modal, PageHeader, RoleGate, Select } from '@/components/ui';
import { useAdminPlatformAuditLogs } from '@/core/api/generated/admin/admin';
import type { AuditLog } from '@/core/api/generated/model';
import { formatDateTime } from '@/lib/format';

const ENTITY_TYPES = [
  { value: '', label: 'All entities' },
  { value: 'order', label: 'Order' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'rider', label: 'Rider' },
  { value: 'user', label: 'User' },
  { value: 'zone', label: 'Zone' },
  { value: 'city', label: 'City' },
  { value: 'coupon', label: 'Coupon' },
  { value: 'ticket', label: 'Ticket' },
  { value: 'app_config', label: 'App config' },
];

export function AuditView() {
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState<AuditLog | null>(null);

  const logs = useAdminPlatformAuditLogs({
    entityType: entityType || undefined,
    entityId: entityId.trim() || undefined,
    limit,
  });

  return (
    <RoleGate permission="audit.view">
      <PageHeader
        title="Audit log"
        subtitle="Every privileged change, who made it and what changed (click a row to inspect)"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setLimit(50);
              }}
              options={ENTITY_TYPES}
            />
            <Input
              placeholder="Entity ID (exact)"
              value={entityId}
              onChange={(e) => {
                setEntityId(e.target.value);
                setLimit(50);
              }}
            />
          </div>
        }
      />
      <ErrorNote error={logs.error} />
      <DataTable
        rows={logs.data?.items}
        loading={logs.isLoading}
        rowKey={(l) => String(l.id)}
        onRowClick={(l) => setSelected(l)}
        onLoadMore={logs.data?.nextCursor && limit < 100 ? () => setLimit((l) => Math.min(100, l + 50)) : undefined}
        columns={[
          { header: 'When', cell: (l) => formatDateTime(l.createdAt) },
          { header: 'Who', cell: (l) => l.actorName ?? l.actorId?.slice(0, 8) ?? 'system' },
          { header: 'Action', cell: (l) => <span className="font-mono text-xs">{l.action}</span> },
          { header: 'Entity', cell: (l) => <span className="text-xs">{l.entityType} {l.entityId?.slice(0, 8)}</span> },
          {
            header: 'Change',
            cell: (l) => (
              <code className="block max-w-lg truncate text-xs text-muted">
                {JSON.stringify({ before: l.before, after: l.after })}
              </code>
            ),
          },
        ]}
      />

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.action} · ${selected.entityType}` : 'Audit entry'}
        subtitle={
          selected
            ? `${formatDateTime(selected.createdAt)} · by ${selected.actorName ?? selected.actorId ?? 'system'} · entity ${selected.entityId ?? '—'}`
            : undefined
        }
        size="lg"
      >
        {selected ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">Before</h3>
              <pre className="max-h-80 overflow-auto rounded-xl border border-border bg-surface-2 p-3 text-xs">
                {JSON.stringify(selected.before ?? null, null, 2)}
              </pre>
            </div>
            <div>
              <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">After</h3>
              <pre className="max-h-80 overflow-auto rounded-xl border border-border bg-surface-2 p-3 text-xs">
                {JSON.stringify(selected.after ?? null, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </RoleGate>
  );
}
