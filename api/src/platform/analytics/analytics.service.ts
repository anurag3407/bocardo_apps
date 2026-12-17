import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { PostHog } from 'posthog-node';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';

export interface CaptureInput {
  event: string;
  /** The person the event is about. Their consent decides whether it is linked to them. */
  userId?: string | null;
  /** Stable id for the thing the event is about (order, restaurant…), used when not linked. */
  subjectId: string;
  properties?: Record<string, unknown>;
  /** Deterministic key so at-least-once outbox redelivery does not double count. */
  dedupeKey?: string;
  timestamp?: Date;
}

const CONSENT_TTL_MS = 5 * 60_000;

// Only event facts can leave the service. Never include free-form cancellation
// text or a different person's identifier, even when the customer opted in.
const metricKeys = new Set([
  'from_status', 'to_status', 'actor_type', 'payment_method', 'payment_status', 'item_count',
  'distance_km', 'item_total', 'delivery_fee', 'packaging_fee', 'platform_fee', 'tax', 'discount',
  'tip', 'order_total', 'revenue', 'currency', 'is_first_order', 'prep_minutes_quoted', 'accept_seconds',
  'prep_seconds', 'pickup_wait_seconds', 'ride_seconds', 'total_delivery_seconds', 'late_by_seconds',
  'cancelled_by', 'seconds_since_placed', 'restaurant_rating', 'rider_rating', 'has_comment',
  'app', 'category', 'attachments',
]);

/**
 * Server-side product analytics (PostHog). Business facts (orders, money, dispatch) are captured
 * here rather than in the apps, so they are complete and cannot be blocked or faked.
 *
 * Consent: an event is linked to a person only when they opted in to analytics. Otherwise it is
 * sent "personless" (no person profile, distinct id derived from the subject), which keeps the
 * aggregate business metrics without building a profile of someone who said no.
 */
@Injectable()
export class AnalyticsService implements OnApplicationShutdown {
  private readonly logger = new Logger(AnalyticsService.name);
  private readonly client: PostHog | null;
  private readonly deniedUntil = new Map<string, number>();
  private readonly policyVersion: string;
  private readonly secret: string;
  private readonly environment: string;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(DB) private readonly db: Db,
  ) {
    this.environment = env.SENTRY_ENVIRONMENT ?? env.NODE_ENV;
    this.policyVersion = env.CONSENT_POLICY_VERSION;
    this.secret = env.APP_SECRET;
    this.client =
      env.POSTHOG_API_KEY && !process.env.OPENAPI_ONLY
        ? new PostHog(env.POSTHOG_API_KEY, {
            host: env.POSTHOG_HOST,
            flushAt: 20,
            flushInterval: 10_000,
          })
        : null;
    if (!this.client && env.NODE_ENV === 'production' && !process.env.OPENAPI_ONLY) {
      this.logger.warn('POSTHOG_API_KEY not set — server-side analytics disabled');
    }
  }

  get enabled() {
    return this.client !== null;
  }

  async capture(input: CaptureInput): Promise<void> {
    if (!this.client) return;
    try {
      const linked = input.userId ? await this.hasConsent(input.userId) : false;
      this.client.capture({
        distinctId: linked ? input.userId! : `anon:${createHmac('sha256', this.secret).update('metrics:' + input.subjectId).digest('hex')}`,
        event: input.event,
        timestamp: input.timestamp,
        uuid: input.dedupeKey ? stableUuid(input.dedupeKey) : undefined,
        properties: {
          ...Object.fromEntries(Object.entries(input.properties ?? {}).filter(([key]) => metricKeys.has(key))),
          source: 'server',
          environment: this.environment,
          ...(linked ? {} : { $process_person_profile: false }),
        },
      });
    } catch {
      // analytics must never break the caller (outbox handlers retry on throw)
      this.logger.debug('Analytics capture failed');
    }
  }

  /** Sets person properties, only for people who opted in. */
  async identify(userId: string, properties: Record<string, unknown>): Promise<void> {
    if (!this.client) return;
    try {
      if (!(await this.hasConsent(userId))) return;
      this.client.identify({ distinctId: userId, properties: { $set: properties } });
    } catch {
      this.logger.debug('Analytics identification failed');
    }
  }

  /** Called when someone answers the consent prompt, so the next event already respects it. */
  rememberConsent(userId: string, value: boolean) {
    // Never cache a positive: an opt-out on another replica must take effect immediately.
    if (value) {
      this.deniedUntil.delete(userId);
      return;
    }
    if (this.deniedUntil.size >= 50_000) this.deniedUntil.clear();
    this.deniedUntil.set(userId, Date.now() + CONSENT_TTL_MS);
  }

  async hasConsent(userId: string): Promise<boolean> {
    if ((this.deniedUntil.get(userId) ?? 0) > Date.now()) return false;
    const row = await this.db
      .selectFrom('profiles')
      .select(['analytics_consent', 'consent_policy_version', 'is_blocked', 'deleted_at'])
      .where('id', '=', userId)
      .executeTakeFirst()
      .catch(() => undefined);
    const allowed = row?.analytics_consent === true && row.consent_policy_version === this.policyVersion &&
      row.is_blocked === false && row.deleted_at === null;
    if (!allowed) this.rememberConsent(userId, false);
    return allowed;
  }

  async onApplicationShutdown() {
    await this.client?.shutdown(5_000).catch(() => undefined);
  }
}

/** RFC 4122-shaped UUID derived from a key: PostHog drops duplicate event uuids. */
export function stableUuid(key: string): string {
  const h = createHash('sha256').update(key).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
