'use client';

import { useSyncExternalStore } from 'react';

/**
 * Cookie / analytics consent for the console (and its public pages). Essential storage (the
 * Supabase session) needs no consent; product analytics (PostHog) and linking error reports to
 * the signed-in admin (Sentry) only run after an explicit "Accept".
 *
 * Bump POLICY_VERSION when the privacy notice changes materially: everyone is asked again.
 */
export const POLICY_VERSION = '2026-12-04';
const KEY = 'bocardo.consent.v1';
const ANON_KEY = 'bocardo.anon_id';

export interface ConsentState {
  analytics: boolean;
  version: string;
  decidedAt: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let cached: ConsentState | null | undefined;
let prefsOpen = false;

function read(): ConsentState | null {
  if (typeof window === 'undefined') return null;
  if (cached !== undefined) return cached;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as ConsentState) : null;
    cached = parsed && typeof parsed.analytics === 'boolean' && parsed.version === POLICY_VERSION ? parsed : null;
  } catch {
    cached = null;
  }
  return cached;
}

function emit() {
  listeners.forEach((l) => l());
}

export function getConsent() {
  return read();
}

export function setConsent(analytics: boolean): ConsentState {
  const next: ConsentState = { analytics, version: POLICY_VERSION, decidedAt: new Date().toISOString() };
  cached = next;
  prefsOpen = false;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    // readable by the server too (e.g. to skip analytics on SSR), never sent to third parties
    document.cookie = `bocardo_consent=${analytics ? 'all' : 'essential'}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  } catch {
    // storage disabled: the choice still applies for this page view
  }
  emit();
  return next;
}

export function openConsentPreferences() {
  prefsOpen = true;
  emit();
}

export function closeConsentPreferences() {
  prefsOpen = false;
  emit();
}

/** Stable per-browser id so a pre-sign-in answer can be tied to the consent log. */
export function anonymousId(): string {
  try {
    let id = window.localStorage.getItem(ANON_KEY);
    if (!id) {
      id = crypto.randomUUID();
      window.localStorage.setItem(ANON_KEY, id);
    }
    return id;
  } catch {
    return 'unknown';
  }
}

function refreshConsent(event: StorageEvent) {
  if (event.key !== null && event.key !== KEY) return;
  cached = undefined;
  emit();
}

function subscribe(l: Listener) {
  if (!listeners.size) window.addEventListener('storage', refreshConsent);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (!listeners.size) window.removeEventListener('storage', refreshConsent);
  };
}

/** `undefined` on the server / first render, `null` when not decided yet. */
export function useConsent() {
  const consent = useSyncExternalStore(subscribe, read, () => undefined);
  const open = useSyncExternalStore(subscribe, () => prefsOpen, () => false);
  return { consent, prefsOpen: open };
}
