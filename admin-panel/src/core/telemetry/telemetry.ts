'use client';

import * as Sentry from '@sentry/nextjs';
import posthog from 'posthog-js';
import type { AdminClaims } from '@/core/auth/claims';
import { env } from '@/core/config/env';
import { getConsent } from './consent';

let started = false;

/**
 * Starts PostHog once analytics consent exists. Safe to call repeatedly; a no-op without a key.
 * Sentry error reporting itself starts in instrumentation-client.ts (anonymous, no PII).
 */
export function startAnalytics() {
  if (started || typeof window === 'undefined' || !env.posthogKey) return;
  if (!getConsent()?.analytics) return;
  started = true;
  posthog.init(env.posthogKey, {
    // first-party proxy (next.config rewrites) so ad blockers don't drop console usage
    api_host: '/ingest',
    ui_host: env.posthogUiHost,
    defaults: '2025-11-30',
    person_profiles: 'identified_only',
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: true,
    capture_performance: { web_vitals: true },
    capture_exceptions: true,
    // the console renders customer phone numbers and addresses: no session replay
    disable_session_recording: true,
    mask_all_text: false,
    mask_all_element_attributes: false,
    respect_dnt: false,
    persistence: 'localStorage+cookie',
    loaded: (ph) => {
      ph.register({ app: 'admin', app_env: process.env.NODE_ENV });
    },
  });
}

/** Turn analytics off immediately (consent withdrawn). */
export function stopAnalytics() {
  if (!started) return;
  posthog.opt_out_capturing();
  posthog.reset();
  started = false;
  Sentry.setUser(null);
}

export function identifyAdmin(claims: AdminClaims | null | undefined) {
  if (!claims?.sub) return;
  if (!getConsent()?.analytics) return;
  startAnalytics();
  if (started) {
    posthog.opt_in_capturing();
    posthog.identify(claims.sub, { admin_role: claims.admin_role ?? null, app: 'admin' });
  }
  Sentry.setUser({ id: claims.sub });
  Sentry.setTag('admin_role', claims.admin_role ?? 'none');
}

export function resetTelemetry() {
  if (started) posthog.reset();
  Sentry.setUser(null);
}

/** Product event. Names are snake_case verbs in the past tense: `order_refunded`. */
export function track(event: string, properties?: Record<string, unknown>) {
  if (!started) return;
  posthog.capture(event, properties);
}
