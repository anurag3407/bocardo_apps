import type { Event } from '@sentry/react-native';

// These apps ship independently (Docker build contexts and EAS project roots).
// Keep the copies in sync; scripts/check-telemetry.mjs checks them and their output.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const knownOperation = /^(?:http\.(?:client|server)|db(?:\.sql\.query)?|navigation|pageload|ui\.(?:load|action|render)|resource\.(?:script|css|img)|app\.start\.(?:cold|warm))$/;
const sections = new Set([
  'admin', 'orders', 'restaurants', 'riders', 'tickets', 'coupons', 'customers',
  'payouts', 'auth', 'users', 'zones', 'health', 'me', 'payments', 'menu', 'cart',
  'webhooks', 'consent', 'analytics', 'search', 'dispatch', 'notifications', 'checkout',
  'order', 'restaurant', 'support', 'addresses', 'login', 'verify', 'account', 'history',
  'earnings', 'profile', 'onboarding', 'settings', 'outlet',
]);

/** Never accept a path as an operation name: tokens can be path segments, not only query values. */
function section(path: unknown) {
  if (typeof path !== 'string') return undefined;
  const first = path.match(/^(?:[A-Z]+ )?\/([a-z-]+)(?:\/|[?#]|$)/)?.[1];
  return first && sections.has(first) ? first : undefined;
}

function filename(path?: string) {
  // Keep generated asset names (and matching debug IDs) for symbolication, not local paths or signed URLs.
  const file = path?.split(/[?#]/, 1)[0].split(/[/\\]/).pop();
  return file && /^[a-zA-Z0-9_.-]{1,140}\.(?:[cm]?[jt]sx?|bundle|hbc)$/.test(file) ? file : undefined;
}

/** Positive selection, not a blacklist: provider errors can embed arbitrary PII in messages,
 * nested extras, frame variables, breadcrumb data, headers, SQL, and navigation state. */
export function safeEvent<T extends Event>(event: T, consentedId?: string | null): T {
  const tags: NonNullable<Event['tags']> = {};
  const input = event.tags ?? {};
  const area = section(input.route) ?? section(event.transaction);
  if (area) tags.area = area;
  if (typeof input.request_id === 'string' && uuid.test(input.request_id)) tags.request_id = input.request_id;
  if (typeof input.method === 'string' && /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(input.method)) tags.method = input.method;
  if (typeof input.app === 'string' && /^(customer|restaurant|rider|admin|api)$/.test(input.app)) tags.app = input.app;
  if (input.stage === 'razorpay_checkout') tags.stage = input.stage;
  if (input.outbox_topic) tags.stage = 'outbox';
  const trace = event.contexts?.trace;
  const op = trace?.op && knownOperation.test(trace.op) ? trace.op : 'operation';
  const safe: Event = {
    type: event.type, event_id: event.event_id, timestamp: event.timestamp,
    start_timestamp: event.start_timestamp, level: event.level, platform: event.platform,
    environment: event.environment, release: event.release, dist: event.dist, tags,
    transaction: event.transaction ? area ?? op : undefined,
    user: consentedId && uuid.test(consentedId) && consentedId === event.user?.id ? { id: consentedId } : undefined,
    contexts: trace ? { trace: { trace_id: trace.trace_id, span_id: trace.span_id, op } } : undefined,
    message: event.message ? 'Application diagnostic' : undefined,
  };
  if (event.exception?.values) {
    safe.exception = {
      values: event.exception.values.map(({ type, mechanism, stacktrace }) => ({
        type: type && /^[A-Z][a-zA-Z]{0,50}(?:Error|Exception)$/.test(type) ? type : 'Error',
        value: tags.stage === 'razorpay_checkout' ? 'Payment SDK failure' : 'Application error',
        mechanism: mechanism ? { type: 'generic', handled: mechanism.handled } : undefined,
        stacktrace: stacktrace?.frames ? {
          frames: stacktrace.frames.map((frame) => ({
            filename: filename(frame.filename), lineno: frame.lineno, colno: frame.colno,
            in_app: frame.in_app, debug_id: frame.debug_id,
            function: frame.function && /^[A-Za-z_$][\w.$<> ]{0,100}$/.test(frame.function)
              ? frame.function : undefined,
          })),
        } : undefined,
      })),
    };
  }
  if (event.debug_meta?.images) {
    safe.debug_meta = {
      images: event.debug_meta.images.flatMap((image) => {
        const file = filename(image.code_file);
        return file && image.type === 'sourcemap'
          ? [{ type: 'sourcemap' as const, code_file: file, debug_id: image.debug_id }] : [];
      }),
    };
  }
  // React Native uses static transactions. Preserve timings, not span data or descriptions.
  if (event.spans) {
    safe.spans = event.spans.map((span) => ({
      span_id: span.span_id, parent_span_id: span.parent_span_id, trace_id: span.trace_id,
      start_timestamp: span.start_timestamp, timestamp: span.timestamp, status: span.status,
      op: span.op && knownOperation.test(span.op) ? span.op : 'operation', data: {},
    }));
  }
  return safe as T;
}

/** Sentry 11 sends spans independently of beforeSend on the API and Next.js. */
export function safeSpan<T extends { name: string; attributes: Record<string, unknown>; links?: unknown[] }>(span: T): T {
  const raw = span.attributes['sentry.op'];
  const op = typeof raw === 'string' && knownOperation.test(raw) ? raw : 'operation';
  const area = section(span.name);
  const status = span.attributes['http.response.status_code'];
  span.name = area ? op + ' /' + area : op;
  span.attributes = { 'sentry.op': op };
  if (typeof status === 'number' && status >= 100 && status < 600) {
    span.attributes['http.response.status_code'] = status;
  }
  delete span.links;
  return span;
}
