import { supabase } from '../auth/supabase';
import { env } from '../config/env';
import { ApiError } from './api-error';

const TIMEOUT_MS = 15_000;

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

async function send(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  init.signal?.addEventListener('abort', () => controller.abort());
  try {
    return await fetch(`${env.apiUrl}${url}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(await authHeader()), ...init.headers },
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ApiError(0, 'TIMEOUT', 'Request timed out. Please try again.');
    }
    const message = err instanceof Error && err.message ? err.message : 'Network request failed';
    throw new ApiError(0, 'NETWORK_ERROR', message);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The single HTTP entry point (also the orval mutator for generated hooks).
 * Adds auth, times out, refreshes an expired session once, and turns error
 * envelopes into ApiError so screens can switch on `error.code`.
 */
let refreshInFlight: Promise<string | null> | null = null;

async function refreshSessionOnce(failedToken: string | undefined): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const { data: current } = await supabase.auth.getSession();
      if (current.session?.access_token && current.session.access_token !== failedToken) {
        return current.session.access_token;
      }
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session?.access_token) {
        const msg = error?.message?.toLowerCase() ?? '';
        if (
          msg.includes('refresh token') ||
          msg.includes('invalid') ||
          error?.status === 400 ||
          error?.status === 401
        ) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        }
        return null;
      }
      return data.session.access_token;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function httpClient<T>(url: string, init: RequestInit = {}): Promise<T> {
  const { data: before } = await supabase.auth.getSession();
  const usedToken = before.session?.access_token;
  let res = await send(url, init);
  if (res.status === 401 && usedToken) {
    const freshToken = await refreshSessionOnce(usedToken);
    if (freshToken) res = await send(url, init);
  }
  const text = await res.text();
  let body: any;
  let parsed = true;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = false;
    body = undefined;
  }
  if (!res.ok) {
    const err = body?.error ?? {};
    throw new ApiError(
      res.status,
      err.code ?? 'HTTP_ERROR',
      err.message ?? (res.status >= 500 ? 'Server temporarily unavailable' : `Request failed (${res.status})`),
      err.details,
      body?.requestId,
    );
  }
  if (text && !parsed) {
    // Captive portals/proxies return HTML with a 200; do not hand `undefined`
    // to screens that expect a model.
    throw new ApiError(res.status, 'INVALID_RESPONSE', 'The server returned an unexpected response');
  }
  return body as T;
}

export default httpClient;

/** Orval uses these to type `error` in generated hooks. */
export type ErrorType<_E> = ApiError;
export type BodyType<B> = B;
