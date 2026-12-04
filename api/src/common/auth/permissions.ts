import type { AdminRole } from './auth-user';

/**
 * Admin RBAC. Every console endpoint asks for exactly one permission; roles are bundles of
 * permissions. super_admin implicitly holds every permission. The console reads this same
 * matrix from GET /admin/access, so the UI can never drift from what the API enforces.
 */
export const ADMIN_ROLE_LIST: readonly AdminRole[] = [
  'super_admin',
  'ops',
  'onboarding',
  'support',
  'finance',
  'viewer',
] as const;

export const ROLE_INFO: Record<AdminRole, { label: string; description: string }> = {
  super_admin: {
    label: 'Super admin',
    description: 'Full access, including admin accounts, cities and platform configuration.',
  },
  ops: {
    label: 'Operations',
    description: 'Runs the live network: orders, dispatch, zones, partner approvals.',
  },
  onboarding: {
    label: 'Onboarding',
    description: 'Reviews restaurant and rider applications and their documents.',
  },
  support: {
    label: 'Support',
    description: 'Helps customers: tickets, order lookups, cancellations and refunds.',
  },
  finance: {
    label: 'Finance',
    description: 'Money: payouts, refunds, coupons, commissions, COD cash and the audit log.',
  },
  viewer: {
    label: 'Viewer',
    description: 'Read-only access to dashboards, analytics, orders and partners.',
  },
};

const ALL: AdminRole[] = ['ops', 'onboarding', 'support', 'finance', 'viewer'];

/** permission → { roles that hold it (besides super_admin), group, human description } */
export const PERMISSIONS = {
  'dashboard.view': { roles: ALL, group: 'Insights', description: 'See the overview dashboard' },
  'analytics.view': {
    roles: ['ops', 'finance', 'viewer'],
    group: 'Insights',
    description: 'See analytics: trends, top restaurants and dishes, product usage',
  },
  'errors.view': {
    roles: ['ops', 'viewer'],
    group: 'Insights',
    description: 'See app health: crashes and errors from Sentry',
  },
  'approvals.view': {
    roles: ['ops', 'onboarding', 'support', 'finance'],
    group: 'Insights',
    description: 'See the approvals inbox',
  },

  'live.view': { roles: ['ops', 'support'], group: 'Operations', description: 'See the live map' },
  'orders.view': {
    roles: ['ops', 'support', 'finance', 'viewer'],
    group: 'Operations',
    description: 'Look up orders and their timelines',
  },
  'orders.cancel': {
    roles: ['ops', 'support'],
    group: 'Operations',
    description: 'Cancel an order',
  },
  'orders.reassign': {
    roles: ['ops'],
    group: 'Operations',
    description: 'Reassign the delivery partner',
  },
  'orders.refund': {
    roles: ['support', 'finance'],
    group: 'Operations',
    description: 'Refund a customer',
  },

  'restaurants.view': {
    roles: ['ops', 'onboarding', 'support', 'finance', 'viewer'],
    group: 'Partners',
    description: 'See restaurants',
  },
  'restaurants.review': {
    roles: ['ops', 'onboarding'],
    group: 'Partners',
    description: 'Open documents, approve, reject or suspend restaurants',
  },
  'restaurants.terms': {
    roles: ['ops', 'finance'],
    group: 'Partners',
    description: 'Change commission and delivery terms',
  },
  'riders.view': {
    roles: ['ops', 'onboarding', 'support', 'finance', 'viewer'],
    group: 'Partners',
    description: 'See delivery partners',
  },
  'riders.review': {
    roles: ['ops', 'onboarding'],
    group: 'Partners',
    description: 'Open KYC documents, approve, reject or suspend riders',
  },
  'riders.cash': {
    roles: ['finance', 'ops'],
    group: 'Partners',
    description: 'Record COD cash deposits',
  },

  'customers.view': {
    roles: ['support', 'ops'],
    group: 'Customers',
    description: 'Look up customers',
  },
  'customers.block': {
    roles: ['support', 'ops'],
    group: 'Customers',
    description: 'Block or unblock accounts',
  },
  'tickets.view': {
    roles: ['support', 'ops'],
    group: 'Customers',
    description: 'See support tickets',
  },
  'tickets.manage': {
    roles: ['support'],
    group: 'Customers',
    description: 'Reply to and resolve tickets',
  },

  'zones.view': {
    roles: ['ops', 'support', 'finance', 'onboarding', 'viewer'],
    group: 'Network',
    description: 'See cities and zones',
  },
  'zones.manage': {
    roles: ['ops'],
    group: 'Network',
    description: 'Draw zones, change fees, surge and rain mode',
  },
  'cities.manage': { roles: [], group: 'Network', description: 'Launch a new city' },

  'coupons.view': {
    roles: ['finance', 'ops', 'viewer'],
    group: 'Money',
    description: 'See coupons',
  },
  'coupons.manage': {
    roles: ['finance'],
    group: 'Money',
    description: 'Create and change coupons',
  },
  'payouts.view': { roles: ['finance'], group: 'Money', description: 'See partner payouts' },
  'payouts.manage': {
    roles: ['finance'],
    group: 'Money',
    description: 'Run payouts and mark them paid',
  },

  'audit.view': { roles: ['finance'], group: 'Platform', description: 'Read the audit log' },
  'data.view': {
    roles: [],
    group: 'Platform',
    description: 'Browse every database table (read-only; secrets stay redacted)',
  },
  'data.export': {
    roles: [],
    group: 'Platform',
    description: 'Download table rows as CSV (audited)',
  },
  'config.manage': {
    roles: [],
    group: 'Platform',
    description: 'Change app configuration and releases',
  },
  'admins.manage': {
    roles: [],
    group: 'Platform',
    description: 'Invite admins and change their roles',
  },
} as const satisfies Record<string, { roles: AdminRole[]; group: string; description: string }>;

export type Permission = keyof typeof PERMISSIONS;

export function rolesWith(permission: Permission): AdminRole[] {
  return ['super_admin', ...PERMISSIONS[permission].roles];
}

export function hasPermission(role: AdminRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return role === 'super_admin' || (PERMISSIONS[permission].roles as AdminRole[]).includes(role);
}

export function permissionsOf(role: AdminRole | null | undefined): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => hasPermission(role, p));
}
