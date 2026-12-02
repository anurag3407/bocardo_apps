export type AppRole = 'customer' | 'restaurant' | 'rider' | 'admin';
export type AdminRole = 'super_admin' | 'ops' | 'support' | 'finance' | 'onboarding' | 'viewer';

/** The authenticated caller, derived from a verified Supabase access token. */
export interface AuthUser {
  id: string;
  roles: AppRole[];
  adminRole: AdminRole | null;
  phone?: string;
  email?: string;
  /** Supabase authenticator assurance level: "aal1" (single factor) or "aal2" (MFA). */
  assuranceLevel?: 'aal1' | 'aal2';
}
