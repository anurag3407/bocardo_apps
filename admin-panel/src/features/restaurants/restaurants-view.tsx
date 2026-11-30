'use client';

import { useState } from 'react';
import { Eye, ShieldCheck } from 'lucide-react';
import { Badge, Button, ConfirmModal, DataTable, ErrorNote, Input, Modal, PageHeader, PromptModal, Tabs } from '@/components/ui';
import {
  adminAccountsSetRestaurantStatus,
  adminAccountsSetRestaurantTerms,
  useAdminAccountsRestaurants,
} from '@/core/api/generated/admin/admin';
import type { AdminAccountsRestaurantsStatus, AdminRestaurant } from '@/core/api/generated/model';
import { can } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { useAction } from '@/features/common/use-action';
import { statusTone } from '@/lib/format';
import { RestaurantReviewModal } from './restaurant-review-modal';

const TABS: { key: AdminAccountsRestaurantsStatus | 'all'; label: string }[] = [
  { key: 'pending', label: 'Pending review' },
  { key: 'active', label: 'Active' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
];

export function RestaurantsView() {
  const { role } = useAdmin();
  const [status, setStatus] = useState<AdminAccountsRestaurantsStatus | 'all'>('pending');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(30);
  const [inspecting, setInspecting] = useState<AdminRestaurant | null>(null);
  const [approveTarget, setApproveTarget] = useState<AdminRestaurant | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminRestaurant | null>(null);
  const [termsTarget, setTermsTarget] = useState<AdminRestaurant | null>(null);
  const [commissionPct, setCommissionPct] = useState('');
  const [radiusKm, setRadiusKm] = useState('');

  const list = useAdminAccountsRestaurants({
    status: status === 'all' ? undefined : status,
    q: q.trim() || undefined,
    limit,
  });

  const setStatusAction = useAction(
    (a: { id: string; status: 'active' | 'suspended' | 'rejected'; reason?: string }) =>
      adminAccountsSetRestaurantStatus(a.id, { status: a.status, reason: a.reason }).then((res) => {
        setInspecting((curr) => (curr?.id === a.id ? res : curr));
        return res;
      }),
    { successMessage: 'Restaurant status updated' },
  );

  const setTerms = useAction(
    (a: { id: string; commissionBps?: number; deliveryRadiusM?: number }) =>
      adminAccountsSetRestaurantTerms(a.id, a).then((res) => {
        setInspecting((curr) => (curr?.id === a.id ? res : curr));
        return res;
      }),
    { successMessage: 'Commercial terms updated' },
  );

  const openTermsEditor = (r: AdminRestaurant) => {
    setTermsTarget(r);
    setCommissionPct(String(r.commissionBps / 100));
    setRadiusKm(String(r.deliveryRadiusM / 1000));
  };

  return (
    <>
      <PageHeader
        title="Restaurants"
        actions={
          <Input
            placeholder="Search by restaurant name"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(30);
            }}
          />
        }
      />
      <Tabs
        value={status}
        onChange={(s) => {
          setStatus(s);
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
            header: 'Restaurant',
            cell: (r) => (
              <div>
                <div className="font-semibold text-text">{r.name}</div>
                <div className="text-xs text-muted">{r.cuisines.join(', ')}</div>
                {r.ownerName ? (
                  <div className="mt-0.5 text-xs text-muted/80">
                    Owner: {r.ownerName} {r.phone ? `(${r.phone})` : ''}
                  </div>
                ) : null}
              </div>
            ),
          },
          {
            header: 'Address',
            cell: (r) => <span className="block max-w-[180px] truncate text-xs text-muted">{r.addressLine}</span>,
          },
          {
            header: 'Compliance (FSSAI/GST)',
            cell: (r) => (
              <div className="space-y-0.5 text-xs">
                <div className="flex items-center gap-1 font-mono">
                  <ShieldCheck className="size-3 text-muted" />
                  <span>FSSAI: {r.fssaiLicense ?? '—'}</span>
                </div>
                {r.fssaiExpiryDate ? <div className="text-[11px] text-muted">Exp: {r.fssaiExpiryDate}</div> : null}
                <div className="max-w-[140px] truncate text-[11px] text-muted">
                  PAN: {r.panNumber ?? '—'} · GST: {r.gstin ?? 'Exempt'}
                </div>
              </div>
            ),
          },
          {
            header: 'Settlement Account',
            cell: (r) => (
              <div className="space-y-0.5 text-xs">
                <div className="max-w-[150px] truncate font-medium text-text">{r.bankBeneficiaryName ?? '—'}</div>
                <div className="font-mono text-[11px] text-muted">
                  {r.bankName ?? 'Bank'} ({r.bankAccountNumber ? `••${r.bankAccountNumber.slice(-4)}` : '—'})
                </div>
                <div className="font-mono text-[11px] text-muted">IFSC: {r.bankIfsc ?? '—'}</div>
              </div>
            ),
          },
          {
            header: 'Terms',
            cell: (r) => (
              <span className="text-xs">
                {r.commissionBps / 100}% · {r.deliveryRadiusM / 1000} km
              </span>
            ),
          },
          {
            header: 'Rating',
            cell: (r) => (r.ratingCount ? `★ ${r.ratingAvg} (${r.ratingCount})` : '—'),
          },
          {
            header: 'Status',
            cell: (r) => (
              <div className="flex flex-col items-start gap-1">
                <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                {r.status === 'active' ? <span className="text-xs text-muted">{r.isOpen ? 'open' : 'closed'}</span> : null}
                {r.rejectionReason && (r.status === 'rejected' || r.status === 'suspended') ? (
                  <span className="block max-w-[140px] truncate text-[11px] text-danger" title={r.rejectionReason}>
                    {r.rejectionReason}
                  </span>
                ) : null}
              </div>
            ),
          },
          {
            header: 'Actions',
            cell: (r) => (
              <div className="flex flex-wrap items-center gap-1">
                <Button variant="secondary" onClick={() => setInspecting(r)} className="h-7 gap-1 px-2 text-xs">
                  <Eye className="size-3" /> Review
                </Button>
                {can(role, 'ops') ? (
                  <>
                    {r.status !== 'active' ? (
                      <Button onClick={() => setApproveTarget(r)} className="h-7 px-2 text-xs">
                        Approve
                      </Button>
                    ) : null}
                    {r.status === 'pending' ? (
                      <Button variant="ghost" onClick={() => setRejectTarget(r)} className="h-7 px-2 text-xs">
                        Reject
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {can(role, 'ops', 'finance') ? (
                  <Button variant="ghost" onClick={() => openTermsEditor(r)} className="h-7 px-2 text-xs">
                    Terms
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />

      <RestaurantReviewModal
        restaurant={inspecting}
        onClose={() => setInspecting(null)}
        onApprove={(id) => {
          const r = list.data?.items.find((x) => x.id === id) ?? inspecting;
          if (r) setApproveTarget(r);
        }}
        onReject={(id, reason) => setStatusAction.mutate({ id, status: 'rejected', reason })}
        onSuspend={(id, reason) => setStatusAction.mutate({ id, status: 'suspended', reason })}
        onEditTerms={openTermsEditor}
        loading={setStatusAction.isPending}
      />

      <ConfirmModal
        open={!!approveTarget}
        onClose={() => setApproveTarget(null)}
        title={`Approve ${approveTarget?.name ?? 'restaurant'}?`}
        message="This marks KYC as verified and activates the outlet on Bocardo so they can go online and accept customer orders."
        confirmLabel="Approve & Activate"
        loading={setStatusAction.isPending}
        onConfirm={() => {
          if (!approveTarget) return;
          setStatusAction.mutate(
            { id: approveTarget.id, status: 'active' },
            { onSuccess: () => setApproveTarget(null) },
          );
        }}
      />

      <PromptModal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title={`Reject ${rejectTarget?.name ?? 'restaurant'}`}
        label="Rejection / correction reason (shown to partner)"
        placeholder="e.g. FSSAI certificate is blurry"
        minLength={3}
        variant="danger"
        confirmLabel="Reject"
        loading={setStatusAction.isPending}
        onSubmit={(reason) => {
          if (!rejectTarget) return;
          setStatusAction.mutate(
            { id: rejectTarget.id, status: 'rejected', reason },
            { onSuccess: () => setRejectTarget(null) },
          );
        }}
      />

      <Modal
        open={!!termsTarget}
        onClose={() => setTermsTarget(null)}
        title={`Commercial terms · ${termsTarget?.name ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTermsTarget(null)} disabled={setTerms.isPending}>
              Cancel
            </Button>
            <Button
              loading={setTerms.isPending}
              disabled={
                commissionPct === '' ||
                Number(commissionPct) < 0 ||
                Number(commissionPct) > 50 ||
                Number(radiusKm) < 0.5 ||
                Number(radiusKm) > 20
              }
              onClick={() => {
                if (!termsTarget) return;
                setTerms.mutate(
                  {
                    id: termsTarget.id,
                    commissionBps: Math.round(Number(commissionPct) * 100),
                    deliveryRadiusM: Math.round(Number(radiusKm) * 1000),
                  },
                  { onSuccess: () => setTermsTarget(null) },
                );
              }}
            >
              Save terms
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input
            label="Platform commission (%) · 0–50%"
            type="number"
            step="0.5"
            min="0"
            max="50"
            value={commissionPct}
            onChange={(e) => setCommissionPct(e.target.value)}
          />
          <Input
            label="Delivery radius (km) · 0.5–20 km"
            type="number"
            step="0.5"
            min="0.5"
            max="20"
            value={radiusKm}
            onChange={(e) => setRadiusKm(e.target.value)}
          />
        </div>
      </Modal>
    </>
  );
}
