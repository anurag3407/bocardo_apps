'use client';

import { BarChart3, Cookie, Lock, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { consentRecord } from '@/core/api/generated/consent/consent';
import { supabase } from '@/core/auth/supabase-browser';
import type { AdminClaims } from '@/core/auth/claims';
import {
  anonymousId,
  closeConsentPreferences,
  POLICY_VERSION,
  setConsent,
  useConsent,
} from '@/core/telemetry/consent';
import { identifyAdmin, resetTelemetry, startAnalytics, stopAnalytics } from '@/core/telemetry/telemetry';

/**
 * Cookie banner: asks once per policy version, re-opens from "Cookie preferences". Rejecting is
 * one click and as prominent as accepting.
 */
export function ConsentBanner() {
  const { consent, prefsOpen } = useConsent();
  const [customState, setCustom] = useState(false);
  const [analyticsChoice, setAnalytics] = useState<boolean | null>(null);
  // re-opened from "Cookie preferences": show the toggles, preset to the current choice
  const custom = customState || prefsOpen;
  const analytics = analyticsChoice ?? consent?.analytics ?? false;

  // Apply cross-tab withdrawals too. Late claims from an older session must not reattach its identity.
  useEffect(() => {
    if (consent === undefined) return;
    if (!consent?.analytics) {
      stopAnalytics();
      return;
    }
    startAnalytics();
    let version = 0;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const attempt = ++version;
      if (!session) {
        resetTelemetry();
        return;
      }
      // Run outside Supabase's auth callback to avoid re-entering its auth lock.
      queueMicrotask(() => {
        if (attempt !== version) return;
        void supabase.auth.getClaims().then(({ data }) => {
          if (attempt === version) identifyAdmin(data?.claims as AdminClaims | undefined);
        }).catch(() => {
          if (attempt === version) resetTelemetry();
        });
      });
    });
    return () => {
      ++version;
      subscription.unsubscribe();
    };
  }, [consent]);

  if (consent === undefined) return null; // server render / first paint
  if (consent && !prefsOpen) return null;

  const decide = (value: boolean) => {
    const before = consent?.analytics;
    setConsent(value);
    if (value) startAnalytics();
    else if (before) stopAnalytics();
    setCustom(false);
    setAnalytics(null);
    // the consent log is best effort: the choice already applies locally
    void consentRecord({
      app: 'admin',
      analytics: value,
      policyVersion: POLICY_VERSION,
      anonymousId: anonymousId(),
      source: consent ? 'settings' : 'banner',
      platform: 'web',
    }).catch(() => undefined);
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="consent-title"
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto max-w-xl rounded-2xl border border-border bg-surface p-5 text-text shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-text">
          <Cookie className="size-[18px]" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="consent-title" className="text-sm font-bold">Your privacy choices</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            We use essential cookies to keep you signed in. With your permission we also use analytics (PostHog) to see
            how the console is used, and attach your account to error reports (Sentry) so we can fix problems faster.
            See our <Link href="/privacy" className="font-semibold text-brand-text underline">privacy policy</Link>.
          </p>
        </div>
        {prefsOpen ? (
          <button onClick={closeConsentPreferences} className="rounded-lg p-1 text-muted hover:bg-surface-2" aria-label="Close">
            <X className="size-4" />
          </button>
        ) : null}
      </div>

      {custom ? (
        <div className="mt-4 flex flex-col gap-2">
          <label className="flex items-start gap-3 rounded-xl border border-border bg-surface-2 p-3">
            <Lock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
            <span className="flex-1">
              <span className="block text-sm font-semibold">Essential</span>
              <span className="block text-xs text-muted">Sign-in session and security. Anonymous crash reports. Always on.</span>
            </span>
            <input type="checkbox" checked disabled className="mt-1 size-4 accent-[var(--brand)]" aria-label="Essential cookies (always on)" />
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:bg-surface-2">
            <BarChart3 className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
            <span className="flex-1">
              <span className="block text-sm font-semibold">Analytics</span>
              <span className="block text-xs text-muted">Page views and selected actions (PostHog); your account on error reports (Sentry).</span>
            </span>
            <input
              type="checkbox"
              checked={analytics}
              onChange={(e) => setAnalytics(e.target.checked)}
              className="mt-1 size-4 accent-[var(--brand)]"
              aria-label="Analytics cookies"
            />
          </label>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <button onClick={() => decide(false)} className="h-9 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-surface-2">
              Essential only
            </button>
            <button onClick={() => decide(analytics)} className="h-9 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:opacity-90">
              Save choices
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button onClick={() => setCustom(true)} className="mr-auto h-9 px-1 text-sm font-semibold text-brand-text hover:underline">
            Customise
          </button>
          <button onClick={() => decide(false)} className="h-9 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-surface-2">
            Essential only
          </button>
          <button onClick={() => decide(true)} className="h-9 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:opacity-90">
            Accept all
          </button>
        </div>
      )}
    </div>
  );
}

/** Footer / sidebar link that re-opens the banner. */
export function ConsentPreferencesLink({ className }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => import('@/core/telemetry/consent').then((m) => m.openConsentPreferences())}>
      Cookie preferences
    </button>
  );
}
