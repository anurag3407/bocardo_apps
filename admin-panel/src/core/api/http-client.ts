import { supabase } from '../auth/supabase-browser';
import { env } from '../config/env';
import { ApiError } from './api-error';

const PERMANENT_CODES = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'session_not_found',
  'session_expired',
  'invalid_grant',
]);

let refreshInFlight: Promise<{ token: string | null; expired: boolean }> | null = null;

async function refreshSessionOnce(
  failedToken: string | undefined,
): Promise<{ token: string | null; expired: boolean }> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const { data: current } = await supabase.auth.getSession();
      if (current.session?.access_token && current.session.access_token !== failedToken) {
        return { token: current.session.access_token, expired: false };
      }
      const { data, error } = await supabase.auth.refreshSession();
      if (data.session?.access_token) {
        return { token: data.session.access_token, expired: false };
      }
      const code = (error as { code?: string } | null)?.code ?? '';
      const name = error?.name ?? '';
      const msg = error?.message?.toLowerCase() ?? '';
      const retryable =
        name === 'AuthRetryableFetchError' ||
        error?.status === 0 ||
        (typeof error?.status === 'number' && error.status >= 500);
      const permanent =
        !retryable &&
        (name === 'AuthSessionMissingError' ||
          PERMANENT_CODES.has(code) ||
          msg.includes('refresh_token') ||
          msg.includes('refresh token') ||
          msg.includes('already used') ||
          msg.includes('invalid_grant'));
      return { token: null, expired: permanent };
    } catch {
      return { token: null, expired: false };
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Single HTTP entry point (also the orval mutator). Attaches the admin's Supabase JWT. */
export async function httpClient<T>(url: string, init: RequestInit = {}): Promise<T> {
  return request<T>(url, init, false);
}

async function request<T>(url: string, init: RequestInit, retried: boolean): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const usedToken = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${url}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(usedToken ? { Authorization: `Bearer ${usedToken}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the Bocardo API');
  }

  // Expired session: refresh once; only redirect to /login when the session is actually dead.
  if (res.status === 401 && !retried) {
    const refreshed = await refreshSessionOnce(usedToken);
    if (refreshed.token) return request<T>(url, init, true);
    if (refreshed.expired) {
      if (typeof window !== 'undefined') window.location.replace('/login');
      throw new ApiError(401, 'SESSION_EXPIRED', 'Session expired, please sign in again');
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to refresh your session. Please retry.');
  }

  const text = await res.text();
  let body: unknown;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      // A Caddy 502/HTML proxy page is not an API error.
      throw new ApiError(
        res.status,
        'INVALID_RESPONSE',
        `The API returned an unexpected response (${res.status})`,
      );
    }
  }
  if (!res.ok) {
    const err =
      (body as { error?: { code?: string; message?: string; details?: unknown } })?.error ?? {};
    throw new ApiError(
      res.status,
      err.code ?? 'HTTP_ERROR',
      err.message ?? `Request failed (${res.status})`,
      err.details,
      (body as { requestId?: string })?.requestId,
    );
  }
  return body as T;
}

export default httpClient;

/** Orval uses these to type `error` in generated hooks. */
export type ErrorType<_E> = ApiError;
export type BodyType<B> = B;
