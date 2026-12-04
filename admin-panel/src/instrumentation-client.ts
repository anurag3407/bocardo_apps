import * as Sentry from '@sentry/nextjs';

/**
 * Browser error + performance reporting. Anonymous by default (no IP, no user, no bodies); the
 * admin's id is attached only after analytics consent (see core/telemetry/telemetry.ts).
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_RELEASE || undefined,
    tracesSampleRate: 0.2,
    // the console shows customer PII: no session replay
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    tracePropagationTargets: [process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000'],
    ignoreErrors: ['ResizeObserver loop', 'Non-Error promise rejection captured', 'AbortError'],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
