'use client';

import { Check, Copy, KeyRound, Minus, ShieldCheck, ShieldOff, UserPlus } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { Badge, Button, Card, ConfirmModal, DataTable, ErrorNote, Input, Modal, PageHeader, RoleGate, Select } from '@/components/ui';
import {
  adminAccountsGrantAdmin,
  adminAccountsInviteAdmin,
  useAdminAccountsAdmins,
} from '@/core/api/generated/admin/admin';
import type { AdminAccount, AdminRoleKey, InviteAdminResultDto } from '@/core/api/generated/model';
import { ROLE_LABEL, type AdminRole } from '@/core/auth/claims';
import { useAccess } from '@/core/auth/use-access';
import { useAction } from '@/features/common/use-action';
import { formatDateTime } from '@/lib/format';

const ROLE_OPTIONS = (Object.keys(ROLE_LABEL) as AdminRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }));

/** super_admin: who has console access, what each role can do, invites and revocation. */
export function AdminsView() {
  const { matrix, claims } = useAccess();
  const admins = useAdminAccountsAdmins();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [form, setForm] = useState({ email: '', fullName: '', adminRole: 'ops' as AdminRoleKey });
  const [result, setResult] = useState<InviteAdminResultDto | null>(null);
  const [revoking, setRevoking] = useState<AdminAccount | null>(null);
  const [copied, setCopied] = useState(false);

  const invite = useAction(adminAccountsInviteAdmin, { successMessage: 'Admin added' });
  const grant = useAction(adminAccountsGrantAdmin, { successMessage: 'Access updated — applies within a minute' });

  const groups = useMemo(() => {
    const out = new Map<string, { key: string; description: string }[]>();
    for (const p of matrix?.permissions ?? []) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
  }, [matrix]);

  const withoutMfa = admins.data?.filter((a) => !a.mfaEnabled).length ?? 0;

  return (
    <RoleGate permission="admins.manage">
      <PageHeader
        title="Admins & roles"
        subtitle="Console access is role based: every action is checked by the API and written to the audit log"
        actions={
          <Button onClick={() => { setResult(null); setInviteOpen(true); }}>
            <UserPlus className="size-4" /> Add admin
          </Button>
        }
      />
      <ErrorNote error={admins.error} />
      {withoutMfa ? (
        <p className="mb-4 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2.5 text-sm text-warning">
          <ShieldOff className="size-4 shrink-0" />
          {withoutMfa} admin{withoutMfa > 1 ? 's have' : ' has'} not set up two-factor authentication. Production requires it at sign-in.
        </p>
      ) : null}

      <DataTable
        rows={admins.data}
        loading={admins.isLoading}
        rowKey={(a) => a.id}
        empty="No admins yet"
        columns={[
          {
            header: 'Admin',
            cell: (a) => (
              <div className="min-w-0">
                <div className="font-semibold">{a.fullName ?? a.email ?? a.phone ?? a.id.slice(0, 8)}</div>
                <div className="text-xs text-muted">{a.email ?? a.phone ?? '—'}</div>
              </div>
            ),
          },
          {
            header: 'Role',
            cell: (a) =>
              a.id === claims?.sub ? (
                <Badge tone="brand">{ROLE_LABEL[a.adminRole as AdminRole]} (you)</Badge>
              ) : (
                <select
                  aria-label={`Role for ${a.email ?? a.id}`}
                  className="h-8 rounded-lg border border-border bg-surface px-2 text-sm"
                  value={a.adminRole}
                  disabled={grant.isPending}
                  onChange={(e) => grant.mutate({ userId: a.id, adminRole: e.target.value as AdminRoleKey })}>
                  {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ),
          },
          {
            header: '2FA',
            cell: (a) => (a.mfaEnabled ? <Badge tone="success">on</Badge> : <Badge tone="warning">off</Badge>),
          },
          { header: 'Last sign-in', cell: (a) => <span className="text-xs text-muted">{formatDateTime(a.lastSignInAt)}</span> },
          {
            header: '',
            className: 'text-right',
            cell: (a) =>
              a.id === claims?.sub ? null : (
                <Button variant="ghost" className="h-7 px-2 text-xs text-danger" onClick={() => setRevoking(a)}>
                  Revoke
                </Button>
              ),
          },
        ]}
      />

      <Card title="What each role can do" className="mt-6">
        {!matrix ? (
          <div className="h-40 animate-pulse rounded-xl bg-surface-2" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="py-2 pr-4 font-semibold">Permission</th>
                  {matrix.roles.map((r) => (
                    <th key={r.key} className="px-2 py-2 text-center font-semibold" title={r.description}>{r.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map(([group, perms]) => (
                  <Fragment key={group}>
                    <tr>
                      <td colSpan={matrix.roles.length + 1} className="pb-1 pt-4 text-[11px] font-bold uppercase tracking-widest text-subtle">{group}</td>
                    </tr>
                    {perms.map((p) => (
                      <tr key={p.key} className="border-b border-border/60">
                        <td className="py-1.5 pr-4">{p.description}</td>
                        {matrix.roles.map((r) => (
                          <td key={r.key} className="px-2 text-center">
                            {r.permissions.includes(p.key) ? (
                              <Check className="mx-auto size-4 text-success" aria-label="allowed" />
                            ) : (
                              <Minus className="mx-auto size-4 text-border" aria-label="not allowed" />
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={result ? 'Admin added' : 'Add an admin'}
        subtitle={result ? undefined : 'Existing accounts are promoted; otherwise a login is created with a one-time password.'}
        size="sm"
        footer={
          result ? (
            <Button onClick={() => setInviteOpen(false)}>Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setInviteOpen(false)}>Cancel</Button>
              <Button
                loading={invite.isPending}
                disabled={!/^\S+@\S+\.\S+$/.test(form.email) || form.fullName.trim().length < 2}
                onClick={() =>
                  invite.mutate(
                    { email: form.email.trim(), fullName: form.fullName.trim(), adminRole: form.adminRole },
                    { onSuccess: (r) => { setResult(r); setForm({ email: '', fullName: '', adminRole: 'ops' }); } },
                  )
                }>
                <ShieldCheck className="size-4" /> Grant access
              </Button>
            </>
          )
        }>
        {result ? (
          result.temporaryPassword ? (
            <div className="flex flex-col gap-3 text-sm">
              <p>Share this one-time password securely. It is shown only once; the admin should change it and enable 2FA after signing in.</p>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-2 p-3 font-mono">
                <KeyRound className="size-4 text-brand-text" />
                <span className="flex-1 break-all">{result.temporaryPassword}</span>
                <Button
                  variant="ghost"
                  className="h-7 px-2"
                  onClick={() => {
                    void navigator.clipboard.writeText(result.temporaryPassword!);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}>
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm">The existing account now has {ROLE_LABEL[result.adminRole as AdminRole]} access. They can sign in with their current password.</p>
          )
        ) : (
          <div className="flex flex-col gap-3">
            <Input label="Full name" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} autoFocus />
            <Input label="Work email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            <Select label="Role" value={form.adminRole} onChange={(e) => setForm((f) => ({ ...f, adminRole: e.target.value as AdminRoleKey }))} options={ROLE_OPTIONS} />
            <p className="text-xs text-muted">{matrix?.roles.find((r) => r.key === form.adminRole)?.description}</p>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title="Revoke console access?"
        message={`${revoking?.fullName ?? revoking?.email ?? 'This admin'} will lose access within a minute. Their customer account is kept.`}
        confirmLabel="Revoke access"
        variant="danger"
        loading={grant.isPending}
        onConfirm={() => void (revoking && grant.mutate({ userId: revoking.id, adminRole: null }, { onSuccess: () => setRevoking(null) }))}
      />
    </RoleGate>
  );
}
