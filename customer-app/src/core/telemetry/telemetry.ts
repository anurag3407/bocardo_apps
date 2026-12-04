import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import Storage from 'expo-sqlite/kv-store';
import PostHog from 'posthog-react-native';
import { env } from '@/core/config/env';
import { analyticsAllowed, useConsent } from './consent-store';

/**
 * One telemetry entry point for the app.
 *  - Sentry: crash + error reporting, always on but anonymous; the account id is attached only
 *    with analytics consent. No bodies, no screenshots, no view hierarchy (PII lives there).
 *  - PostHog: product analytics, created only after the person opts in, torn down on opt-out.
 * Every function is a no-op when its key is missing (local dev, forks).
 */

const appVersion = Constants.expoConfig?.version ?? '0.0.0';
let posthog: PostHog | null = null;
let currentUserId: string | null = null;
let superProps: Record<string, string | number | boolean | null> = {};

export function initTelemetry() {
  if (env.sentryDsn) {
    Sentry.init({
      dsn: env.sentryDsn,
      environment: __DEV__ ? 'development' : 'production',
      release: `bocardo-${env.app}@${appVersion}`,
      sendDefaultPii: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
      reportAccessibilityIdentifier: false,
      tracesSampleRate: __DEV__ ? 1 : 0.1,
      enableAutoSessionTracking: true,
      integrations: [Sentry.expoRouterIntegration()],
      initialScope: { tags: { app: env.app } },
      beforeBreadcrumb(crumb) {
        // console breadcrumbs can carry OTPs and phone numbers from debug logs
        if (crumb.category === 'console') return null;
        if (crumb.data?.url) crumb.data.url = String(crumb.data.url).split('?')[0];
        return crumb;
      },
    });
  }
  applyConsent();
  useConsent.subscribe((s, prev) => {
    if (s.analytics !== prev.analytics || s.version !== prev.version) applyConsent();
  });
}

/** Start or stop PostHog to match the stored consent. */
function applyConsent() {
  if (analyticsAllowed()) {
    if (!posthog && env.posthogKey) {
      posthog = new PostHog(env.posthogKey, {
        host: env.posthogHost,
        captureAppLifecycleEvents: true,
        persistence: 'file',
        customStorage: {
          getItem: (k) => Storage.getItemSync(k),
          setItem: (k, v) => Storage.setItemSync(k, v),
          removeItem: (k) => void Storage.removeItemSync(k),
        },
        flushAt: 20,
        flushInterval: 30_000,
        enableSessionReplay: false,
        personProfiles: 'identified_only',
        errorTracking: { autocapture: { uncaughtExceptions: false, unhandledRejections: false, console: [] } },
      });
      void posthog.register({ app: env.app, ...superProps });
    } else {
      void posthog?.optIn();
    }
    if (currentUserId) {
      posthog?.identify(currentUserId, { app: env.app });
      Sentry.setUser({ id: currentUserId });
    }
  } else {
    if (posthog) {
      void posthog.optOut();
      posthog.reset();
    }
    Sentry.setUser(null);
  }
}

/** After sign-in (or on launch with a session). Ids only: never phone numbers or names. */
export function identifyUser(userId: string, properties: Record<string, string | number | boolean | null> = {}) {
  currentUserId = userId;
  if (!analyticsAllowed()) return;
  posthog?.identify(userId, { app: env.app, ...properties });
  Sentry.setUser({ id: userId });
}

export function resetUser() {
  currentUserId = null;
  posthog?.reset();
  Sentry.setUser(null);
}

/** Properties sent with every event (city, veg mode…). Low-cardinality values only. */
export function setSuperProperties(props: Record<string, string | number | boolean | null>) {
  superProps = { ...superProps, ...props };
  void posthog?.register(props);
  for (const [k, v] of Object.entries(props)) Sentry.setTag(k, v === null ? 'none' : String(v));
}

/** Product event: snake_case, past tense (`item_added_to_cart`). */
export function track(event: string, properties?: Record<string, unknown>) {
  if (!posthog || !analyticsAllowed()) return;
  posthog.capture(event, properties as never);
}

export function trackScreen(name: string, properties?: Record<string, unknown>) {
  if (!posthog || !analyticsAllowed()) return;
  void posthog.screen(name, properties as never);
}

/** Handled errors worth knowing about (payment SDK failures, etc.). */
export function reportError(error: unknown, context?: Record<string, unknown>) {
  Sentry.captureException(error, context ? { extra: context } : undefined);
}

export { Sentry };
