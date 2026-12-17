import * as Sentry from '@sentry/nextjs';
import { safeEvent, safeSpan } from './core/telemetry/safe-event';

/** Server / edge error reporting for the console's Node runtime and proxy. */
export async function register() {
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  if (process.env.NEXT_RUNTIME === 'nodejs' || process.env.NEXT_RUNTIME === 'edge') {
    Sentry.init({
      dsn,
      environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
      release: process.env.NEXT_PUBLIC_RELEASE || undefined,
      tracesSampleRate: 0.1,
      beforeBreadcrumb: () => null,
      beforeSendSpan: safeSpan,
      beforeSend: (event) => safeEvent(event),
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
      },
    });
  }
}

export const onRequestError = Sentry.captureRequestError;
