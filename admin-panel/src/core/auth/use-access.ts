'use client';

import { createContext, useContext } from 'react';
import type { AccessMatrixDto } from '@/core/api/generated/model';
import type { Permission } from './claims';
import { useAdmin } from './use-admin';

export const AdminPermissions = createContext<AccessMatrixDto | undefined>(undefined);

/** Access is verified once at the console boundary. Never grant from an old browser token. */
export function useAccess() {
  const { claims } = useAdmin();
  const matrix = useContext(AdminPermissions);
  const can = (permission: Permission) => matrix?.me.permissions.includes(permission) ?? false;
  return { claims, role: matrix?.me.role ?? null, can, matrix, ready: !!claims && !!matrix };
}
