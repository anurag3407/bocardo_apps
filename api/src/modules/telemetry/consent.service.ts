import { Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';
import { AnalyticsService } from '../../platform/analytics/analytics.service';
import type { ConsentStateDto, RecordConsentDto } from './consent.dto';

@Injectable()
export class ConsentService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly analytics: AnalyticsService,
  ) {}

  async state(userId: string | undefined): Promise<ConsentStateDto> {
    const base = { policyVersion: this.env.CONSENT_POLICY_VERSION };
    if (!userId) return { ...base, analytics: null, answeredVersion: null, updatedAt: null };
    const row = await this.db
      .selectFrom('profiles')
      .select(['analytics_consent', 'consent_policy_version', 'consent_updated_at'])
      .where('id', '=', userId)
      .executeTakeFirst();
    return {
      ...base,
      analytics: row?.consent_policy_version === this.env.CONSENT_POLICY_VERSION ? row.analytics_consent : null,
      answeredVersion: row?.consent_policy_version ?? null,
      updatedAt: row?.consent_updated_at ? new Date(row.consent_updated_at).toISOString() : null,
    };
  }

  /** Appends the answer to the consent log and, when signed in, makes it the person's current choice. */
  async record(userId: string | undefined, input: RecordConsentDto, ip: string | undefined) {
    await this.db.transaction().execute(async (tx) => {
      await tx
        .insertInto('consent_records')
        .values({
          user_id: userId ?? null,
          anonymous_id: input.anonymousId ?? null,
          app: input.app,
          analytics: input.analytics,
          policy_version: input.policyVersion,
          source: input.source,
          platform: input.platform ?? null,
          app_version: input.appVersion ?? null,
          ip_hash: ip
            ? createHmac('sha256', this.env.APP_SECRET).update(ip).digest('hex').slice(0, 32)
            : null,
        })
        .execute();
      if (userId) {
        await tx
          .updateTable('profiles')
          .set({
            analytics_consent: input.analytics && input.policyVersion === this.env.CONSENT_POLICY_VERSION,
            consent_policy_version: input.policyVersion,
            consent_updated_at: new Date(),
          })
          .where('id', '=', userId)
          .where('deleted_at', 'is', null)
          .execute();
      }
    });
    if (userId) this.analytics.rememberConsent(userId, input.analytics && input.policyVersion === this.env.CONSENT_POLICY_VERSION);
    return this.state(userId);
  }
}
