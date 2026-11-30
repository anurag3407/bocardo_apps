'use client';

import { useState } from 'react';
import { Badge, Button, Card, DataTable, ErrorNote, Input, Modal, PageHeader, RoleGate, Select } from '@/components/ui';
import { adminPlatformCreateCoupon, adminPlatformUpdateCoupon, useAdminPlatformCoupons } from '@/core/api/generated/admin/admin';
import type { AdminCoupon } from '@/core/api/generated/model';
import { can } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { useAction } from '@/features/common/use-action';
import { formatDateTime, formatPaise } from '@/lib/format';

export function CouponsView() {
  const { role } = useAdmin();
  const canEdit = can(role, 'finance');
  const coupons = useAdminPlatformCoupons();
  const create = useAction(adminPlatformCreateCoupon, { successMessage: 'Coupon created' });
  const update = useAction(
    (a: { id: string; body: Parameters<typeof adminPlatformUpdateCoupon>[1] }) => adminPlatformUpdateCoupon(a.id, a.body),
    { successMessage: 'Coupon updated' },
  );

  const [f, setF] = useState({
    code: '',
    description: '',
    type: 'percent',
    value: '',
    maxDiscount: '',
    minOrder: '',
    maxUses: '',
    perUser: '1',
    firstOrder: 'no',
    validUntil: '',
  });
  const [editing, setEditing] = useState<AdminCoupon | null>(null);
  const [editForm, setEditForm] = useState({
    description: '',
    minOrder: '',
    maxUses: '',
    perUser: '1',
    validUntil: '',
  });

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = () =>
    create.mutate(
      {
        code: f.code.toUpperCase(),
        description: f.description || null,
        discountType: f.type as 'percent' | 'flat',
        discountValue: f.type === 'percent' ? Number(f.value) : Math.round(Number(f.value) * 100),
        maxDiscountPaise: f.maxDiscount ? Math.round(Number(f.maxDiscount) * 100) : null,
        minOrderPaise: f.minOrder ? Math.round(Number(f.minOrder) * 100) : 0,
        maxUses: f.maxUses ? Number(f.maxUses) : null,
        perUserLimit: Number(f.perUser) || 1,
        firstOrderOnly: f.firstOrder === 'yes',
        validUntil: f.validUntil ? new Date(`${f.validUntil}T23:59:59`).toISOString() : null,
        isActive: true,
      },
      { onSuccess: () => setF({ ...f, code: '', description: '', value: '', validUntil: '' }) },
    );

  const openEdit = (c: AdminCoupon) => {
    setEditing(c);
    setEditForm({
      description: c.description ?? '',
      minOrder: String(c.minOrderPaise / 100),
      maxUses: c.maxUses ? String(c.maxUses) : '',
      perUser: String(c.perUserLimit),
      validUntil: c.validUntil ? c.validUntil.slice(0, 10) : '',
    });
  };

  return (
    <RoleGate allowed={['finance', 'ops']}>
      <PageHeader title="Coupons" subtitle="Platform-funded unless tied to a restaurant" />
      {canEdit ? (
        <Card title="New coupon" className="mb-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <Input label="Code" value={f.code} onChange={set('code')} placeholder="WELCOME50" />
            <Select
              label="Type"
              value={f.type}
              onChange={set('type')}
              options={[
                { value: 'percent', label: '% off' },
                { value: 'flat', label: '₹ off' },
              ]}
            />
            <Input label={f.type === 'percent' ? 'Percent' : 'Amount ₹'} type="number" value={f.value} onChange={set('value')} />
            <Input label="Max discount ₹" type="number" value={f.maxDiscount} onChange={set('maxDiscount')} />
            <Input label="Min order ₹" type="number" value={f.minOrder} onChange={set('minOrder')} />
            <Input label="Total uses" type="number" value={f.maxUses} onChange={set('maxUses')} placeholder="unlimited" />
            <Input label="Uses per customer" type="number" value={f.perUser} onChange={set('perUser')} />
            <Select
              label="First order only"
              value={f.firstOrder}
              onChange={set('firstOrder')}
              options={[
                { value: 'no', label: 'No' },
                { value: 'yes', label: 'Yes' },
              ]}
            />
            <Input label="Valid until" type="date" value={f.validUntil} onChange={set('validUntil')} />
            <Input label="Description" value={f.description} onChange={set('description')} />
            <div className="col-span-2 flex items-end md:col-span-5 md:justify-end">
              <Button loading={create.isPending} disabled={!f.code.trim() || !f.value} onClick={submit}>
                Create coupon
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      <ErrorNote error={coupons.error} />
      <DataTable
        rows={coupons.data}
        loading={coupons.isLoading}
        rowKey={(c) => c.id}
        columns={[
          {
            header: 'Code',
            cell: (c) => (
              <div>
                <span className="font-mono font-semibold">{c.code}</span>
                {c.description ? <div className="text-xs text-muted">{c.description}</div> : null}
              </div>
            ),
          },
          {
            header: 'Offer',
            cell: (c) =>
              c.discountType === 'percent'
                ? `${c.discountValue}% off${c.maxDiscountPaise ? ` up to ${formatPaise(c.maxDiscountPaise)}` : ''}`
                : `${formatPaise(c.discountValue)} off`,
          },
          { header: 'Min order', cell: (c) => formatPaise(c.minOrderPaise) },
          { header: 'Used', cell: (c) => `${c.usedCount}${c.maxUses ? ` / ${c.maxUses}` : ''}` },
          { header: 'Valid until', cell: (c) => formatDateTime(c.validUntil) },
          { header: 'Status', cell: (c) => <Badge tone={c.isActive ? 'success' : 'neutral'}>{c.isActive ? 'active' : 'off'}</Badge> },
          {
            header: canEdit ? 'Actions' : '',
            cell: (c) =>
              canEdit ? (
                <div className="flex gap-1">
                  <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => openEdit(c)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => update.mutate({ id: c.id, body: { isActive: !c.isActive } })}
                  >
                    {c.isActive ? 'Disable' : 'Enable'}
                  </Button>
                </div>
              ) : null,
          },
        ]}
      />

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Edit coupon · ${editing?.code ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={update.isPending}>
              Cancel
            </Button>
            <Button
              loading={update.isPending}
              onClick={() => {
                if (!editing) return;
                update.mutate(
                  {
                    id: editing.id,
                    body: {
                      description: editForm.description.trim() || null,
                      minOrderPaise: editForm.minOrder ? Math.round(Number(editForm.minOrder) * 100) : 0,
                      maxUses: editForm.maxUses ? Number(editForm.maxUses) : null,
                      perUserLimit: Number(editForm.perUser) || 1,
                      validUntil: editForm.validUntil ? new Date(`${editForm.validUntil}T23:59:59`).toISOString() : null,
                    },
                  },
                  { onSuccess: () => setEditing(null) },
                );
              }}
            >
              Save changes
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input
            label="Description"
            value={editForm.description}
            onChange={(e) => setEditForm((x) => ({ ...x, description: e.target.value }))}
          />
          <Input
            label="Min order ₹"
            type="number"
            value={editForm.minOrder}
            onChange={(e) => setEditForm((x) => ({ ...x, minOrder: e.target.value }))}
          />
          <Input
            label="Total uses (blank = unlimited)"
            type="number"
            value={editForm.maxUses}
            onChange={(e) => setEditForm((x) => ({ ...x, maxUses: e.target.value }))}
          />
          <Input
            label="Uses per customer"
            type="number"
            value={editForm.perUser}
            onChange={(e) => setEditForm((x) => ({ ...x, perUser: e.target.value }))}
          />
          <Input
            label="Valid until"
            type="date"
            value={editForm.validUntil}
            onChange={(e) => setEditForm((x) => ({ ...x, validUntil: e.target.value }))}
          />
        </div>
      </Modal>
    </RoleGate>
  );
}
