import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { DB, json, type Db, type Executor } from '../../infra/database/database';
import type { ClientApp } from '../../infra/database/db.types';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { AuditService } from '../../platform/audit/audit.service';
import { ACTIVE_ORDER_STATUSES } from '../orders/domain/order-state-machine';
import { normalizeOtpPhone } from '../otp/otp-rules';
import { parseIosRelease } from './users.dto';
import type {
  DeletionRequestDto,
  ProfileDto,
  PublishReleaseDto,
  UpdateProfileDto,
} from './users.dto';

export interface AppReleaseEntry {
  latestVersion: string;
  versionCode?: number;
  minVersion?: string;
  apkUrl: string;
  releaseNotes?: string | null;
  updatedAt?: string;
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async getProfile(userId: string): Promise<ProfileDto> {
    const p = await this.db
      .selectFrom('profiles')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!p || p.deleted_at) throw AppError.notFound('Profile');
    return {
      id: p.id,
      fullName: p.full_name,
      phone: p.phone,
      email: p.email,
      avatarUrl: p.avatar_url,
      roles: p.roles as ProfileDto['roles'],
      adminRole: p.admin_role,
    };
  }

  async updateProfile(userId: string, input: UpdateProfileDto) {
    await this.db
      .updateTable('profiles')
      .set({
        ...(input.fullName !== undefined ? { full_name: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.avatarUrl !== undefined ? { avatar_url: input.avatarUrl } : {}),
      })
      .where('id', '=', userId)
      .where('deleted_at', 'is', null)
      .execute();
    return this.getProfile(userId);
  }

  async addRole(userId: string, role: 'restaurant' | 'rider', executor: Executor = this.db) {
    await executor
      .updateTable('profiles')
      .set({ roles: sql`array_append(roles, ${role})` })
      .where('id', '=', userId)
      .where('deleted_at', 'is', null)
      .where(sql<boolean>`not (${role} = any(roles))`)
      .execute();
  }

  /**
   * A shared sign-in is closed across the three apps. Keep the surrogate profile
   * for historical order/ledger FKs, but make it unusable in this transaction.
   * There are no network calls while these locks are held.
   */
  async deleteAccount(userId: string) {
    await this.db.transaction().execute(async (tx) => {
      const profile = await tx.selectFrom('profiles').select(['deleted_at', 'admin_role'])
        .where('id', '=', userId).forUpdate().executeTakeFirst();
      if (!profile || profile.deleted_at) return;
      if (profile.admin_role === 'super_admin')
        throw AppError.conflict('TRANSFER_ADMIN_ACCESS', 'Transfer your super admin role before deleting this account.');

      // Capture pre-update paths under lock: UPDATE ... RETURNING would yield nulls.
      const rider = await tx.selectFrom('riders')
        .select(['aadhaar_front_path', 'aadhaar_back_path', 'pan_card_path', 'license_front_path',
          'license_back_path', 'rc_document_path', 'bank_cheque_document_path'])
        .where('id', '=', userId).forUpdate().executeTakeFirst();

      // Only the last owner can close an outlet. Staff/manager departures and
      // shared ownership must not erase the organisation's KYC or bank data.
      const owned = await tx.selectFrom('restaurant_members').select('restaurant_id')
        .where('user_id', '=', userId).where('role', '=', 'owner').execute();
      const outlets = owned.length ? await tx.selectFrom('restaurants')
        .select(['id', 'fssai_document_path', 'pan_document_path', 'gst_document_path', 'bank_cheque_document_path'])
        .where('id', 'in', owned.map((m) => m.restaurant_id)).orderBy('id').forUpdate().execute() : [];
      const others = outlets.length ? await tx.selectFrom('restaurant_members').select('restaurant_id')
        .where('restaurant_id', 'in', outlets.map((r) => r.id))
        .where('role', '=', 'owner').where('user_id', '!=', userId).execute() : [];
      const shared = new Set(others.map((m) => m.restaurant_id));
      const closing = outlets.filter((r) => !shared.has(r.id));
      const closingIds = closing.map((r) => r.id);

      const active = tx.selectFrom('orders').select('id').where('status', 'in', ACTIVE_ORDER_STATUSES).limit(1);
      if (await active.where('customer_id', '=', userId).executeTakeFirst())
        throw AppError.conflict('ACTIVE_ORDER_EXISTS', 'Please wait until your current order is completed');
      if (rider && await active.where('rider_id', '=', userId).executeTakeFirst())
        throw AppError.conflict('ACTIVE_DELIVERY_EXISTS', 'Please wait until your active delivery is completed');
      if (closingIds.length && await active.where('restaurant_id', 'in', closingIds).executeTakeFirst())
        throw AppError.conflict('ACTIVE_OUTLET_ORDER', 'Finish the outstanding outlet orders before closing the account');

      await tx.updateTable('profiles').set({
        full_name: 'Deleted user', phone: null, email: null, avatar_url: null,
        roles: ['customer'], admin_role: null, deleted_at: new Date(), is_blocked: true,
        analytics_consent: false, consent_updated_at: new Date(),
      }).where('id', '=', userId).execute();
      await tx.deleteFrom('addresses').where('user_id', '=', userId).execute();
      await tx.deleteFrom('device_tokens').where('user_id', '=', userId).execute();
      await tx.deleteFrom('restaurant_members').where('user_id', '=', userId).execute();

      if (rider) {
        await tx.updateTable('riders').set({
          is_online: false, current_order_id: null, kyc_status: 'suspended',
          last_lat: null, last_lng: null, last_seen_at: null, city_id: null,
          aadhaar_number: null, aadhaar_front_path: null, aadhaar_back_path: null,
          pan_number: null, pan_card_path: null, vehicle_number: null, license_number: null,
          license_expiry_date: null, license_front_path: null, license_back_path: null,
          rc_number: null, rc_document_path: null, insurance_policy_number: null, insurance_expiry_date: null,
          bank_account_number: null, bank_ifsc: null, bank_beneficiary_name: null, bank_name: null,
          bank_cheque_document_path: null, current_address: null, dob: null, gender: null,
          emergency_contact_name: null, emergency_contact_phone: null, emergency_contact_relation: null,
          rejection_reason: null,
        }).where('id', '=', userId).execute();
        await tx.deleteFrom('rider_location_pings').where('rider_id', '=', userId).execute();
      }
      if (closingIds.length) {
        await tx.updateTable('restaurants').set({
          is_open: false, status: 'suspended',
          phone: null, email: null, owner_name: null, owner_phone: null, owner_email: null,
          fssai_document_path: null, pan_document_path: null, gst_document_path: null,
          bank_cheque_document_path: null, bank_account_number: null, bank_ifsc: null,
          bank_beneficiary_name: null, bank_name: null, pan_number: null, rejection_reason: null,
        }).where('id', 'in', closingIds).execute();
      }
      const docs = [
        ...Object.values(rider ?? {}),
        ...closing.flatMap((r) => [r.fssai_document_path, r.pan_document_path, r.gst_document_path, r.bank_cheque_document_path]),
      ];
      const paths = [...new Set(docs.filter((path): path is string =>
        typeof path === 'string' && path.startsWith(`${userId}/`) && !path.includes('..')))];
      // An auth outage must not block document erasure (or vice versa).
      await this.outbox.enqueue(tx, 'account.identity.delete', { userId });
      if (paths.length) await this.outbox.enqueue(tx, 'account.kyc.delete', { userId, paths });
    });
  }

  async appConfig(app: ClientApp) {
    const rows = await this.db
      .selectFrom('app_config')
      .select(['key', 'value'])
      .where('key', 'in', ['min_app_version', 'app_releases', 'ios_releases', 'support', 'campaign_icon'])
      .execute();
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value])) as {
      min_app_version?: Record<string, string>;
      app_releases?: Record<string, AppReleaseEntry>;
      ios_releases?: Partial<Record<ClientApp, unknown>>;
      support?: { phone?: string; email?: string };
      campaign_icon?: Record<string, string> | string;
    };
    const campaign =
      typeof byKey.campaign_icon === 'string'
        ? byKey.campaign_icon
        : byKey.campaign_icon?.[app] ?? null;
    const release = byKey.app_releases?.[app];

    return {
      minVersion: release?.minVersion ?? byKey.min_app_version?.[app] ?? '0.0.0',
      latestVersion: release?.latestVersion ?? null,
      apkUrl: release?.apkUrl ?? null,
      releaseNotes: release?.releaseNotes ?? null,
      supportPhone: byKey.support?.phone ?? null,
      supportEmail: byKey.support?.email ?? null,
      campaignIcon: campaign ?? null,
      iosRelease: parseIosRelease(byKey.ios_releases?.[app]),
    };
  }

  /** Atomically records a new mobile APK release in `app_config` (`app_releases`). */
  async publishRelease(input: PublishReleaseDto) {
    return this.db.transaction().execute(async (tx) => {
      const existingRows = await tx
        .selectFrom('app_config')
        .select(['key', 'value'])
        .where('key', 'in', ['app_releases', 'min_app_version'])
        .forUpdate()
        .execute();
      const map = Object.fromEntries(existingRows.map((r) => [r.key, r.value])) as {
        app_releases?: Record<string, AppReleaseEntry>;
        min_app_version?: Record<string, string>;
      };

      const prevRelease = map.app_releases?.[input.app];
      const nextMin = input.force
        ? input.version
        : (input.minVersion ?? prevRelease?.minVersion ?? '0.0.1');

      const entry: AppReleaseEntry = {
        latestVersion: input.version,
        versionCode: input.versionCode,
        minVersion: nextMin,
        apkUrl: input.apkUrl,
        releaseNotes: input.releaseNotes ?? null,
        updatedAt: new Date().toISOString(),
      };
      const nextReleases = { ...(map.app_releases ?? {}), [input.app]: entry };

      await tx
        .insertInto('app_config')
        .values({ key: 'app_releases', value: json(nextReleases) })
        .onConflict((oc) =>
          oc.column('key').doUpdateSet({ value: json(nextReleases), updated_at: new Date() }),
        )
        .execute();

      if (input.force) {
        const nextMinVersions = { ...(map.min_app_version ?? {}), [input.app]: input.version };
        await tx
          .insertInto('app_config')
          .values({ key: 'min_app_version', value: json(nextMinVersions) })
          .onConflict((oc) =>
            oc.column('key').doUpdateSet({ value: json(nextMinVersions), updated_at: new Date() }),
          )
          .execute();
      }

      await this.audit.record(tx, {
        actorId: null,
        action: 'app.release',
        entityType: 'app_config',
        entityId: input.app,
        before: prevRelease ?? null,
        after: entry,
      });

      return entry;
    });
  }

  /** Logs a web deletion request and opens an ops/support ticket if the phone matches an account. */
  async requestDeletion(input: DeletionRequestDto) {
    const parsed = normalizeOtpPhone(input.phone, ['91']);
    if (!parsed.ok) {
      throw AppError.badRequest(parsed.reason, 'Enter a valid 10-digit Indian mobile number');
    }
    // profiles.phone is stored in E.164 (from Supabase Auth); older rows and
    // admin-entered values may be digits-only. Match both.
    const profile = await this.db
      .selectFrom('profiles')
      .select(['id', 'deleted_at'])
      .where('phone', 'in', [parsed.phone, `+${parsed.phone}`])
      .executeTakeFirst();

    await this.db.transaction().execute(async (tx) => {
      if (profile && !profile.deleted_at) {
        await tx
          .insertInto('support_tickets')
          .values({
            user_id: profile.id,
            app: input.app,
            category: 'account',
            subject: 'Web account deletion request',
            description:
              input.reason?.trim() ||
              `Account deletion requested via web form for +${parsed.phone} (${input.app}).`,
          })
          .execute();
      }
      await this.audit.record(tx, {
        // The web form is unauthenticated; never attribute the request to the
        // account owner (that would let anyone forge the victim's audit trail).
        actorId: null,
        action: 'account.deletion_requested',
        entityType: 'user',
        entityId: profile?.id,
        after: {
          app: input.app,
          phoneMasked: `${parsed.phone.slice(0, 4)}…${parsed.phone.slice(-2)}`,
          matchedAccount: Boolean(profile && !profile.deleted_at),
          reason: input.reason ?? null,
        },
      });
    });
  }
}
