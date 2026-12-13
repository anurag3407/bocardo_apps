export type AppRole = 'customer' | 'restaurant' | 'rider' | 'admin';

export interface StoredSessionLike {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: unknown;
}

export interface RefreshErrorLike {
  code?: string;
  message?: string;
  status?: number;
  name?: string;
}

const DEFAULT_EXPIRY_MARGIN_MS = 90_000;

const PUBLIC_NO_AUTH_PREFIXES = ['/app-config/', '/auth/', '/public/'];
const OPTIONAL_AUTH_PREFIXES = ['/home-feed', '/consent', '/restaurants', '/search', '/zones'];

const PERMANENT_REFRESH_CODES = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'session_not_found',
  'session_expired',
  'invalid_grant',
]);

/** Roles are put into the access token by the Supabase custom access token hook. */
export function rolesFromToken(token: string | undefined): AppRole[] {
  if (!token) return [];
  try {
    const part = token.split('.')[1];
    if (!part) return [];
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    return Array.isArray(payload.app_roles) ? payload.app_roles : ['customer'];
  } catch {
    return [];
  }
}

export function isSessionExpiringSoon(
  session: { expires_at?: number | null } | null | undefined,
  marginMs = DEFAULT_EXPIRY_MARGIN_MS,
  now = Date.now(),
): boolean {
  if (!session?.expires_at) return false;
  return session.expires_at * 1000 - now < marginMs;
}

export function isValidStoredSession(value: unknown): value is StoredSessionLike {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.access_token === 'string' &&
    candidate.access_token.length > 0 &&
    typeof candidate.refresh_token === 'string' &&
    candidate.refresh_token.length > 0
  );
}

/**
 * Only explicit revoked/not-found refresh errors warrant clearing a persisted session.
 * Network errors, 5xx responses, AuthSessionMissingError (400), and commit-guard 409s
 * must never wipe the user's stored session.
 */
export function isPermanentRefreshError(error: RefreshErrorLike | null | undefined): boolean {
  if (!error) return false;
  if (error.name === 'AuthSessionMissingError' || error.name === 'AuthRetryableFetchError') {
    return false;
  }
  if (error.code && PERMANENT_REFRESH_CODES.has(error.code)) {
    return true;
  }
  const msg = error.message?.toLowerCase() ?? '';
  return (
    msg.includes('refresh_token_not_found') ||
    msg.includes('refresh token not found') ||
    msg.includes('refresh_token_already_used') ||
    msg.includes('already used') ||
    msg.includes('invalid_grant')
  );
}

export function isPublicNoAuthPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return PUBLIC_NO_AUTH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function isOptionalAuthPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return OPTIONAL_AUTH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export function defaultAuthStorageKey(supabaseUrl: string): string {
  try {
    const host = new URL(supabaseUrl).hostname.split('.')[0];
    return host ? `sb-${host}-auth-token` : 'supabase.auth.token';
  } catch {
    return 'supabase.auth.token';
  }
}

export function isPrimaryAuthStorageKey(key: string): boolean {
  return !key.endsWith('-user') && !key.includes('-code-verifier');
}
