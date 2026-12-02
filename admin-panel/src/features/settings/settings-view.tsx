'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, ErrorNote, Input, Modal, PageHeader, RoleGate, Textarea } from '@/components/ui';
import { adminPlatformSetAppConfig, useAdminPlatformAppConfig } from '@/core/api/generated/admin/admin';
import { useAction } from '@/features/common/use-action';

/** super_admin only: remote config (forced update, dispatch tuning, feature flags). */
export function SettingsView() {
  const config = useAdminPlatformAppConfig();
  const save = useAction(
    (a: { key: string; value: unknown }) => adminPlatformSetAppConfig(a.key, { value: a.value }),
    { successMessage: 'Config saved' },
  );

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newKeyOpen, setNewKeyOpen] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('{}');

  let newValParsed: unknown = undefined;
  let newValValid = false;
  try {
    newValParsed = JSON.parse(newVal);
    newValValid = true;
  } catch {}

  return (
    <RoleGate permission="config.manage">
      <PageHeader
        title="Settings"
        subtitle="Remote app configuration: forced updates, dispatch tuning and feature flags"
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
