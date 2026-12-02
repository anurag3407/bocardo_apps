'use client';

import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ROLE_LABEL, type Permission } from '@/core/auth/claims';
import { useAccess } from '@/core/auth/use-access';
import { Card } from './index';

/** Guards console pages client-side so restricted roles see a clear message instead of 403 errors. */
export function RoleGate({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { ready, role, can } = useAccess();
  if (!ready) return null;
  if (!can(permission)) {
    return (
      <Card className="mx-auto mt-10 max-w-md text-center">
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
          <ShieldAlert className="size-6" />
        </div>
        <h2 className="text-lg font-bold">Access restricted</h2>
        <p className="mt-1 text-sm text-muted">
          Your role (<span className="font-semibold">{role ? ROLE_LABEL[role] : 'none'}</span>) does not include{' '}
          <code className="rounded bg-surface-2 px-1 text-xs">{permission}</code>. Ask a super admin if you need it.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold text-brand-text hover:underline">
          Back to overview
        </Link>
      </Card>
    );
  }
  return <>{children}</>;
}
