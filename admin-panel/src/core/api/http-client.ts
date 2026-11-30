import { supabase } from '../auth/supabase-browser';
import { env } from '../config/env';
import { ApiError } from './api-error';

/** Single HTTP entry point (also the orval mutator). Attaches the admin's Supabase JWT. */
export async function httpClient<T>(url: string, init: RequestInit = {}): Promise<T> {
  return request<T>(url, init, false);
}

async function request<T>(url: string, init: RequestInit, retried: boolean): Promise<T> {
  const { data } = await supabase.auth.getSession();
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${url}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the Bocardo API');
  }

  // Expired session: refresh once, otherwise return to login instead of
  // rendering a console where every action fails.
  if (res.status === 401 && !retried) {
    const { error } = await supabase.auth.refreshSession();
    if (!error) return request<T>(url, init, true);
    if (typeof window !== 'undefined') window.location.replace('/login');
    throw new ApiError(401, 'SESSION_EXPIRED', 'Session expired, please sign in again');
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
