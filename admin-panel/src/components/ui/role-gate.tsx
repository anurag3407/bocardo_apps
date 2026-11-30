'use client';

import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { can, type AdminRole } from '@/core/auth/claims';
import { useAdmin } from '@/core/auth/use-admin';
import { Card } from './index';

/** Guards console pages client-side so restricted roles see a clear message instead of 403 errors. */
export function RoleGate({ allowed, children }: { allowed: AdminRole[]; children: ReactNode }) {
  const { claims, role } = useAdmin();
  if (!claims) return null;
  if (!can(role, ...allowed)) {
    return (
      <Card className="mx-auto mt-10 max-w-md text-center">
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
          <ShieldAlert className="size-6" />
        </div>
        <h2 className="text-lg font-bold">Access restricted</h2>
        <p className="mt-1 text-sm text-muted">
          Your role (<span className="font-semibold capitalize">{role?.replace('_', ' ') ?? 'none'}</span>) does not have permission to view this section.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold text-brand-text hover:underline">
          Back to overview
        </Link>
      </Card>
    );
  }
  return <>{children}</>;
}
