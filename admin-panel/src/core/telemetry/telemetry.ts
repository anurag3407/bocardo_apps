'use client';

import * as Sentry from '@sentry/nextjs';
import posthog from 'posthog-js';
import { isAdmin, type AdminClaims } from '@/core/auth/claims';
import { env } from '@/core/config/env';
import { getConsent } from './consent';
import { consoleProperties } from './console-properties';

let initialized = false;
let active = false;
let identified: string | null = null;

const optedIn = () => typeof window !== 'undefined' && getConsent()?.analytics === true && navigator.doNotTrack !== '1';

function optional(action: () => void) {
  try {
    action();
  } catch {
    // Telemetry and browser storage can be blocked. Never interrupt sign-in, work or logout.
  }
}

export function startAnalytics() {
  if (active || !optedIn() || !env.posthogKey.trim()) return;
  optional(() => {
    if (!initialized) {
      posthog.init(env.posthogKey.trim(), {
        // Send directly: proxying third-party ingestion can forward the console's session cookies.
        api_host: env.posthogHost,
        ui_host: env.posthogUiHost,
        defaults: '2025-11-30',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        capture_pageleave: false,
        autocapture: false,
        capture_performance: false,
        capture_exceptions: false,
        disable_session_recording: true,
        disable_surveys: true,
        disable_external_dependency_loading: true,
        advanced_disable_feature_flags: true,
        save_referrer: false,
        save_campaign_params: false,
        disable_capture_url_hashes: true,
        mask_all_text: true,
        mask_all_element_attributes: true,
        ip: false,
        respect_dnt: true,
        persistence: 'memory',
        before_send: (event) => {
          if (!event || !optedIn()) return null;
          return {
            ...event,
            properties: consoleProperties(event.properties),
            $set: undefined,
            $set_once: undefined,
          };
        },
      });
      initialized = true;
    } else {
      posthog.opt_in_capturing();
    }
    active = true;
  });
}

export function stopAnalytics() {
  // Sentry can be configured without PostHog. Clear its identity on every withdrawal.
  active = false;
  resetTelemetry();
  if (initialized) optional(() => posthog.opt_out_capturing());
}

export function identifyAdmin(claims: AdminClaims | null | undefined) {
  if (!claims?.sub || !isAdmin(claims) || !optedIn()) {
    resetTelemetry();
    return;
  }
  if (identified === claims.sub) return;
  if (identified) resetTelemetry();
  startAnalytics();
  identified = claims.sub;
  if (active) optional(() => posthog.identify(claims.sub));
  if (env.sentryDsn) optional(() => Sentry.setUser({ id: claims.sub }));
}

export function resetTelemetry() {
  identified = null;
  if (initialized) optional(() => posthog.reset());
  if (env.sentryDsn) optional(() => Sentry.setUser(null));
}

/** Capture only explicit action names; never copy the visible label or row contents. */
export function track(event: string) {
  if (!active || !optedIn() || !/^[a-z_]{1,64}$/.test(event)) return;
  optional(() => posthog.capture(event));
}
