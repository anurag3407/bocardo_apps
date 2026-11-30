'use client';

import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, ErrorNote, Input, Modal, PageHeader, RoleGate, Select, Textarea } from '@/components/ui';
import {
  adminAccountsGrantAdmin,
  adminPlatformSetAppConfig,
  useAdminAccountsUsers,
  useAdminPlatformAppConfig,
} from '@/core/api/generated/admin/admin';
import type { GrantAdminDtoAdminRole } from '@/core/api/generated/model';
import { useAction } from '@/features/common/use-action';

/** super_admin only: remote config (forced update, dispatch tuning) and console access. */
export function SettingsView() {
  const config = useAdminPlatformAppConfig();
  const users = useAdminAccountsUsers({ limit: 100 });
  const save = useAction(
    (a: { key: string; value: unknown }) => adminPlatformSetAppConfig(a.key, { value: a.value }),
    { successMessage: 'Config saved' },
  );
  const grant = useAction(adminAccountsGrantAdmin, { successMessage: 'Console access updated' });

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [invite, setInvite] = useState({ identifier: '', role: 'ops' });
  const [newKeyOpen, setNewKeyOpen] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('{}');

  const admins = useMemo(
    () => (users.data?.items ?? []).filter((u) => u.roles.includes('admin') || u.adminRole),
    [users.data?.items],
  );

  let newValParsed: unknown = undefined;
  let newValValid = false;
  try {
    newValParsed = JSON.parse(newVal);
    newValValid = true;
  } catch {}

  const submitGrant = () => {
    const raw = invite.identifier.trim();
    if (!raw) return;
    const isEmail = raw.includes('@');
    grant.mutate({
      ...(isEmail ? { email: raw } : { phone: raw }),
      adminRole: invite.role === 'none' ? null : (invite.role as GrantAdminDtoAdminRole),
    });
  };

  return (
    <RoleGate allowed={[]}>
      <PageHeader
        title="Settings"
        subtitle="Remote app config and console role management (super admin only)"
        actions={
          <Button variant="secondary" onClick={() => setNewKeyOpen(true)}>
            <Plus className="size-4" /> Add config key
          </Button>
        }
      />
      <ErrorNote error={config.error} />
      <div className="grid gap-4 lg:grid-cols-2">
        {config.data?.map((entry) => {
          const draft = drafts[entry.key] ?? JSON.stringify(entry.value, null, 2);
          let parsed: unknown = undefined;
          let valid = false;
          try {
            parsed = JSON.parse(draft);
            valid = true;
          } catch {}
          return (
            <Card
              key={entry.key}
              title={entry.key}
              actions={
                <Button
                  disabled={!valid || !(entry.key in drafts)}
                  loading={save.isPending}
                  onClick={() => save.mutate({ key: entry.key, value: parsed })}
                >
                  Save
                </Button>
              }
            >
              <Textarea
                rows={6}
                value={draft}
                onChange={(e) => setDrafts((d) => ({ ...d, [entry.key]: e.target.value }))}
              />
              {!valid ? <p className="mt-1 text-xs text-danger">Invalid JSON</p> : null}
            </Card>
          );
        })}

        <Card title="Grant / revoke console access">
          <div className="flex flex-col gap-3">
            <Input
              label="User email or phone (must have signed in once)"
              placeholder="ops@bocardo.in or +919876543210"
              value={invite.identifier}
              onChange={(e) => setInvite((i) => ({ ...i, identifier: e.target.value }))}
            />
            <Select
              label="Role"
              value={invite.role}
              onChange={(e) => setInvite((i) => ({ ...i, role: e.target.value }))}
              options={[
                { value: 'ops', label: 'Ops' },
                { value: 'support', label: 'Support' },
                { value: 'finance', label: 'Finance' },
                { value: 'super_admin', label: 'Super admin' },
                { value: 'none', label: 'Revoke access' },
              ]}
            />
            <Button loading={grant.isPending} disabled={!invite.identifier.trim()} onClick={submitGrant}>
              Apply
            </Button>
            {grant.data ? (
              <p className="text-xs text-success">Updated. The user must sign in again to refresh their role claims.</p>
            ) : null}
          </div>
        </Card>

        <Card title={`Current console admins (${admins.length})`}>
          {admins.length ? (
            <ul className="divide-y divide-border text-sm">
              {admins.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{a.fullName ?? a.email ?? a.phone ?? a.id.slice(0, 8)}</div>
                    <div className="truncate text-xs text-muted">{a.email ?? a.phone ?? '—'}</div>
                  </div>
                  <Badge tone="brand">{a.adminRole ?? 'admin'}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Loading admin list…</p>
          )}
        </Card>
      </div>

      <Modal
        open={newKeyOpen}
        onClose={() => setNewKeyOpen(false)}
        title="Add app_config entry"
        subtitle="Key must be lower_snake_case (2–40 chars)."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewKeyOpen(false)} disabled={save.isPending}>
              Cancel
            </Button>
            <Button
              loading={save.isPending}
              disabled={!/^[a-z_]{2,40}$/.test(newKey.trim()) || !newValValid}
              onClick={() => {
                save.mutate(
                  { key: newKey.trim(), value: newValParsed },
                  {
                    onSuccess: () => {
                      setNewKey('');
                      setNewVal('{}');
                      setNewKeyOpen(false);
                    },
                  },
                );
              }}
            >
              Create config
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input label="Key" placeholder="e.g. feature_flags" value={newKey} onChange={(e) => setNewKey(e.target.value)} autoFocus />
          <Textarea label="JSON Value" rows={5} value={newVal} onChange={(e) => setNewVal(e.target.value)} />
          {!newValValid ? <p className="text-xs text-danger">Invalid JSON</p> : null}
        </div>
      </Modal>
    </RoleGate>
  );
}
