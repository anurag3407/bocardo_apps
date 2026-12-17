import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import PostHog, { PostHogPersistedProperty } from 'posthog-react-native';
import { env } from '@/core/config/env';
import { analyticsAllowed, useConsent } from './consent-store';
import { safeEvent } from './safe-event';
import { analyticsPayload, usageProperties } from './usage';

const appVersion = Constants.expoConfig?.version ?? '0.0.0';
let started = false;
let sentryReady = false;
let identityReady = false;
let posthog: PostHog | null = null;
let currentUserId: string | null = null;
let superProps: ReturnType<typeof usageProperties> = {};

// Optional diagnostics must never block authentication, order placement or delivery.
function optional(action: () => unknown) {
  try {
    void Promise.resolve(action()).catch(() => undefined);
  } catch {
    // No fallback logging: provider errors may themselves contain private data.
  }
}

const allowed = () =>
  identityReady && analyticsAllowed() && useConsent.getState().owner === currentUserId;

export function initTelemetry() {
  if (started) return;
  started = true;
  if (env.sentryDsn.trim()) optional(() => {
    Sentry.init({
      dsn: env.sentryDsn.trim(),
      environment: __DEV__ ? 'development' : 'production',
      release: 'bocardo-' + env.app + '@' + appVersion,
      sendDefaultPii: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
      reportAccessibilityIdentifier: false,
      enableAutoBreadcrumbTracking: false,
      enableCaptureFailedRequests: false,
      tracesSampleRate: __DEV__ ? 1 : 0.05,
      enableAutoSessionTracking: true,
      integrations: [Sentry.expoRouterIntegration()],
      initialScope: { tags: { app: env.app } },
      beforeBreadcrumb: () => null,
      beforeSend: (event) => safeEvent(event, allowed() ? currentUserId : null),
      beforeSendTransaction: (event) => safeEvent(event),
    });
    sentryReady = true;
  });
  // Wait for the restored session before considering a persisted opt-in.
  useConsent.subscribe((s, prev) => {
    if (s.analytics !== prev.analytics || s.version !== prev.version) applyConsent();
  });
}

function forgetIdentity() {
  superProps = {};
  const client = posthog;
  if (client) {
    // PostHog reset retains unsent events and resets opt-out to its default.
    // Empty the queue and opt OUT last, keeping one inert SDK instance.
    optional(() => client.setPersistedProperty(PostHogPersistedProperty.Queue, []));
    optional(() => client.reset());
    optional(() => client.optOut());
  }
  if (sentryReady) optional(() => Sentry.setUser(null));
}

function applyConsent() {
  if (!allowed()) {
    forgetIdentity();
    return;
  }
  if (sentryReady) optional(() => Sentry.setUser(currentUserId ? { id: currentUserId } : null));
  if (!env.posthogKey.trim()) return;
  optional(() => {
    if (!posthog) {
      posthog = new PostHog(env.posthogKey.trim(), {
        host: env.posthogHost,
        // Don't resume an old account's file-backed analytics queue on a shared phone.
        persistence: 'memory',
        captureAppLifecycleEvents: false,
        disableGeoip: true,
        disableRemoteFeatureFlags: true,
        disableSurveys: true,
        enableSessionReplay: false,
        personProfiles: 'identified_only',
        errorTracking: { autocapture: false, exceptionSteps: { enabled: false } },
        flushAt: 20,
        flushInterval: 30_000,
        maxQueueSize: 100,
        before_send: (event) => {
          if (!allowed()) return null;
          return {
            ...event,
            properties: analyticsPayload(event.properties ?? {}, env.app),
            $set: event.$set ? { app: env.app } : undefined,
            $set_once: undefined,
          };
        },
      });
    } else {
      optional(() => posthog?.optIn());
    }
    if (currentUserId) posthog.identify(currentUserId, { app: env.app });
  });
}

export function identifyUser(userId: string) {
  if (identityReady && userId === currentUserId) return;
  if (currentUserId) forgetIdentity();
  currentUserId = userId;
  identityReady = true;
  useConsent.getState().bindOwner(userId);
  applyConsent();
}

export function resetUser() {
  if (identityReady && currentUserId === null) return;
  currentUserId = null;
  identityReady = true;
  useConsent.getState().bindOwner(null);
  applyConsent();
}

export function setSuperProperties(props: Record<string, string | number | boolean | null>) {
  if (allowed()) superProps = { ...superProps, ...usageProperties(props) };
}

export function track(event: string, properties?: Record<string, unknown>) {
  if (!posthog || !allowed() || !/^[a-z_]{1,64}$/.test(event)) return;
  optional(() => posthog?.capture(event, { ...superProps, ...usageProperties(properties) }));
}

export function trackScreen(name: string) {
  // SDK auto-routing is optional. The explicit file-route tag works on Expo
  // versions without the internal router store and never includes route params.
  if (sentryReady) optional(() => Sentry.setTag('route', name));
  if (!posthog || !allowed()) return;
  optional(() => posthog?.screen(name));
}

export function reportError(error: unknown, context?: Record<string, unknown>) {
  if (!sentryReady) return;
  const stage = context?.where === 'razorpay_checkout' ? 'razorpay_checkout' : 'handled';
  optional(() => Sentry.captureException(error, { tags: { stage } }));
}

export { Sentry };
