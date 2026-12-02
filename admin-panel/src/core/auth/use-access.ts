'use client';

import { useMemo } from 'react';
import { useAdminInsightsAccess } from '@/core/api/generated/admin/admin';
import { fallbackCan, type Permission } from './claims';
import { useAdmin } from './use-admin';

/** What the signed-in admin may do. Mirrors the API's checks so the UI only offers what works. */
export function useAccess() {
  const { claims, role } = useAdmin();
  const access = useAdminInsightsAccess({ query: { enabled: !!claims, staleTime: 5 * 60_000, retry: 1 } });
  const granted = useMemo(() => new Set(access.data?.me.permissions ?? []), [access.data]);
  // the server's view of the role wins: it reflects a role change before the token refreshes
  const liveRole = access.data?.me.role ?? role;

  const can = (permission: Permission) => (access.data ? granted.has(permission) : fallbackCan(liveRole, permission));
  return { claims, role: liveRole, can, matrix: access.data, ready: !!claims };
}
