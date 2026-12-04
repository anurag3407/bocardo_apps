export type AdminRole = 'super_admin' | 'ops' | 'onboarding' | 'support' | 'finance' | 'viewer';

export interface AdminClaims {
  sub: string;
  email?: string;
  app_roles?: string[];
  admin_role?: AdminRole | null;
}

export const isAdmin = (c: AdminClaims | null | undefined) => !!c?.app_roles?.includes('admin') && !!c.admin_role;

export const ROLE_LABEL: Record<AdminRole, string> = {
  super_admin: 'Super admin',
  ops: 'Operations',
  onboarding: 'Onboarding',
  support: 'Support',
  finance: 'Finance',
  viewer: 'Viewer',
};

/**
 * Offline mirror of the API's permission matrix (api/src/common/auth/permissions.ts). The live
 * matrix from GET /admin/access replaces it as soon as it loads, so the two cannot drift for long;
 * this copy only avoids a flash of "no access" on first paint.
 */
const ALL: AdminRole[] = ['ops', 'onboarding', 'support', 'finance', 'viewer'];
export const FALLBACK_PERMISSIONS = {
  'dashboard.view': ALL,
  'analytics.view': ['ops', 'finance', 'viewer'],
  'errors.view': ['ops', 'viewer'],
  'approvals.view': ['ops', 'onboarding', 'support', 'finance'],
  'live.view': ['ops', 'support'],
  'orders.view': ['ops', 'support', 'finance', 'viewer'],
  'orders.cancel': ['ops', 'support'],
  'orders.reassign': ['ops'],
  'orders.refund': ['support', 'finance'],
  'restaurants.view': ['ops', 'onboarding', 'support', 'finance', 'viewer'],
  'restaurants.review': ['ops', 'onboarding'],
  'restaurants.terms': ['ops', 'finance'],
  'riders.view': ['ops', 'onboarding', 'support', 'finance', 'viewer'],
  'riders.review': ['ops', 'onboarding'],
  'riders.cash': ['finance', 'ops'],
  'customers.view': ['support', 'ops'],
  'customers.block': ['support', 'ops'],
  'tickets.view': ['support', 'ops'],
  'tickets.manage': ['support'],
  'zones.view': ['ops', 'support', 'finance', 'onboarding', 'viewer'],
  'zones.manage': ['ops'],
  'cities.manage': [],
  'coupons.view': ['finance', 'ops', 'viewer'],
  'coupons.manage': ['finance'],
  'payouts.view': ['finance'],
  'payouts.manage': ['finance'],
  'audit.view': ['finance'],
  'data.view': [],
  'data.export': [],
  'config.manage': [],
  'admins.manage': [],
} as const satisfies Record<string, readonly AdminRole[]>;

export type Permission = keyof typeof FALLBACK_PERMISSIONS;

export function fallbackCan(role: AdminRole | null | undefined, permission: Permission) {
  if (!role) return false;
  return role === 'super_admin' || (FALLBACK_PERMISSIONS[permission] as readonly AdminRole[]).includes(role);
}
