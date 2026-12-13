import {
  isOptionalAuthPath,
  isPermanentRefreshError,
  isPublicNoAuthPath,
} from '../auth/auth-policy';
import { supabase } from '../auth/supabase';
import { env } from '../config/env';
import { readPersistedSession } from '../storage/kv';
import { ApiError } from './api-error';

const TIMEOUT_MS = 15_000;

async function send(url: string, init: RequestInit, token: string | undefined): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  init.signal?.addEventListener('abort', () => controller.abort());
  try {
    return await fetch(`${env.apiUrl}${url}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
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
      if (
        current.session?.access_token &&
        (!failedToken || current.session.access_token !== failedToken)
      ) {
        return current.session.access_token;
      }
      const { data, error } = await supabase.auth.refreshSession();
      if (data.session?.access_token) {
        return data.session.access_token;
      }
      // Only force local sign-out if the API already rejected failedToken AND GoTrue
      // returned a permanent token-revoked error (e.g. clock skew where proactive-preserve
      // kept an expired-on-server session). Transient/network/missing-session errors
      // must never destroy a persisted session.
      if (failedToken && isPermanentRefreshError(error)) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function resolveAuthToken(url: string): Promise<string | undefined> {
  if (isPublicNoAuthPath(url)) return undefined;

  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) return data.session.access_token;

  const persisted = await readPersistedSession();
  if (!persisted) return undefined;

  // A session is persisted locally, so getSession() failed refresh transiently (or hit cooldown).
  const fresh = await refreshSessionOnce(undefined);
  if (fresh) return fresh;

  if (!(await readPersistedSession())) return undefined;
  if (isOptionalAuthPath(url)) return undefined;

  throw new ApiError(
    0,
    'NETWORK_ERROR',
    'Unable to refresh your session. Check your internet connection and try again.',
  );
}

export async function httpClient<T>(url: string, init: RequestInit = {}): Promise<T> {
  const usedToken = await resolveAuthToken(url);
  let res = await send(url, init, usedToken);
  if (res.status === 401 && usedToken) {
    const freshToken = await refreshSessionOnce(usedToken);
    if (freshToken) {
      res = await send(url, init, freshToken);
    } else if (await readPersistedSession()) {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'Unable to refresh your session. Check your internet connection and try again.',
      );
    }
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
