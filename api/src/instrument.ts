/**
 * Sentry must initialise before Fastify, pg and http are imported so its auto-instrumentation can
 * patch them; main.ts imports this file first. Without SENTRY_DSN this does nothing.
 */
import * as Sentry from '@sentry/node';

try {
  process.loadEnvFile();
} catch {
  // no .env file — rely on the real environment
}

const dsn = process.env.SENTRY_DSN?.trim();
if (dsn && !process.env.OPENAPI_ONLY) {
  const rate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1');
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release:
      process.env.GIT_SHA && process.env.GIT_SHA !== 'unknown'
        ? `bocardo-api@${process.env.GIT_SHA}`
        : undefined,
    serverName: process.env.RELEASE_TAG,
    tracesSampleRate: Number.isFinite(rate) ? rate : 0.1,
    // Never ship bodies, cookies, query data or locals: phone numbers, addresses and OTPs live
    // in them. Headers are allow-listed. (SDK v11 collects all of these by default.)
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { allow: ['user-agent', 'x-request-id', 'x-app-version', 'x-client-app'] },
        response: false,
      },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    // health probes and the outbox poller would otherwise dominate the trace quota
    tracesSampler: ({ name, inheritOrSampleWith }) => {
      if (/\/(health|ready|live)\b/.test(name)) return 0;
      return inheritOrSampleWith(Number.isFinite(rate) ? rate : 0.1);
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
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        if (event.request.headers) {
          for (const h of [
            'authorization',
            'cookie',
            'x-razorpay-signature',
            'upstash-signature',
          ]) {
            delete event.request.headers[h];
          }
        }
      }
      return event;
    },
  });
}
