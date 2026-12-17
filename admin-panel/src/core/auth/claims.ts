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

// Type-only list. The signed-in operator's actual grants come from GET /admin/access.
export type Permission =
  | 'dashboard.view'
  | 'analytics.view'
  | 'errors.view'
  | 'approvals.view'
  | 'live.view'
  | 'orders.view'
  | 'orders.cancel'
  | 'orders.reassign'
  | 'orders.refund'
  | 'restaurants.view'
  | 'restaurants.review'
  | 'restaurants.terms'
  | 'riders.view'
  | 'riders.review'
  | 'riders.cash'
  | 'customers.view'
  | 'customers.block'
  | 'tickets.view'
  | 'tickets.manage'
  | 'zones.view'
  | 'zones.manage'
  | 'cities.manage'
  | 'coupons.view'
  | 'coupons.manage'
  | 'payouts.view'
  | 'payouts.manage'
  | 'audit.view'
  | 'data.view'
  | 'data.export'
  | 'config.manage'
  | 'admins.manage';
