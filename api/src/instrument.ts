/**
 * Sentry must initialise before Fastify, pg and http are imported so its auto-instrumentation can
 * patch them; main.ts imports this file first. Without SENTRY_DSN this does nothing.
 */
import * as Sentry from '@sentry/node';
import { safeEvent, safeSpan } from './safe-event';

try {
  process.loadEnvFile();
} catch {
  // no .env file — rely on the real environment
}

const dsn = process.env.SENTRY_DSN?.trim();
if (dsn && !process.env.OPENAPI_ONLY) {
  const requested = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1');
  const rate = Number.isFinite(requested) && requested >= 0 && requested <= 1 ? requested : 0.1;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release:
      process.env.GIT_SHA && process.env.GIT_SHA !== 'unknown'
        ? `bocardo-api@${process.env.GIT_SHA}`
        : undefined,
    serverName: process.env.RELEASE_TAG,
    beforeBreadcrumb: () => null,
    beforeSendSpan: safeSpan,
    // Never ship bodies, cookies, query data or locals: phone numbers, addresses and OTPs live
    // in them. The error hook keeps only a server-generated request ID for correlation.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    // Health probes would otherwise dominate the trace quota.
    tracesSampler: ({ name, inheritOrSampleWith }) => {
      if (/\/(health|ready|live)\b/.test(name)) return 0;
      return rate === 0 ? 0 : inheritOrSampleWith(rate);
    },
    beforeSend(event, hint) {
      const original = hint?.originalException as
        | { message?: string; code?: string; stack?: string }
        | undefined;
      if (
        original?.message === 'aborted' &&
        (original.code === 'ECONNRESET' ||
          original.stack?.includes('abortIncoming') ||
          original.stack?.includes('socketOnClose'))
      ) {
        return null;
      }
      return safeEvent(event);
    },
  });
}
