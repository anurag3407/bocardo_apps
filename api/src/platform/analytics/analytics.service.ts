import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { createHash } from 'node:crypto';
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
  private readonly consentCache = new Map<string, { value: boolean; expires: number }>();
  private readonly environment: string;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(DB) private readonly db: Db,
  ) {
    this.environment = env.SENTRY_ENVIRONMENT ?? env.NODE_ENV;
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
        distinctId: linked ? input.userId! : `anon:${input.subjectId}`,
        event: input.event,
        timestamp: input.timestamp,
        uuid: input.dedupeKey ? stableUuid(input.dedupeKey) : undefined,
        properties: {
          ...input.properties,
          source: 'server',
          environment: this.environment,
          ...(linked ? {} : { $process_person_profile: false }),
        },
      });
    } catch (err) {
      // analytics must never break the caller (outbox handlers retry on throw)
      this.logger.debug(`capture ${input.event} failed: ${(err as Error).message}`);
    }
  }

  /** Sets person properties, only for people who opted in. */
  async identify(userId: string, properties: Record<string, unknown>): Promise<void> {
    if (!this.client) return;
    try {
      if (!(await this.hasConsent(userId))) return;
      this.client.identify({ distinctId: userId, properties: { $set: properties } });
    } catch (err) {
      this.logger.debug(`identify failed: ${(err as Error).message}`);
    }
  }

  /** Called when someone answers the consent prompt, so the next event already respects it. */
  rememberConsent(userId: string, value: boolean) {
    this.consentCache.set(userId, { value, expires: Date.now() + CONSENT_TTL_MS });
  }

  async hasConsent(userId: string): Promise<boolean> {
    const hit = this.consentCache.get(userId);
    if (hit && hit.expires > Date.now()) return hit.value;
    const row = await this.db
      .selectFrom('profiles')
      .select('analytics_consent')
      .where('id', '=', userId)
      .executeTakeFirst()
      .catch(() => undefined);
    const value = row?.analytics_consent === true;
    if (this.consentCache.size > 50_000) this.consentCache.clear();
    this.consentCache.set(userId, { value, expires: Date.now() + CONSENT_TTL_MS });
    return value;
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
