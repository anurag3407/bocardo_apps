import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { forgetAdminRole } from '../../common/auth/auth.guard';
import { AppError } from '../../common/errors/app-error';
import { ENV, type Env } from '../../config/env';
import { iso } from '../../common/http/schemas';
import { DB, type Db } from '../../infra/database/database';
import type { AdminRole, Restaurant } from '../../infra/database/db.types';
import { StorageService } from '../../infra/storage/storage.service';
import { AuditService } from '../../platform/audit/audit.service';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { CatalogCache } from '../catalog/catalog.cache';
import { RiderPool } from '../dispatch/rider-pool.service';
import type {
  AdminRestaurantDto,
  AdminRestaurantsQueryDto,
  AdminRiderDto,
  AdminRidersQueryDto,
  AdminAccountListDto,
  AdminUsersQueryDto,
  GrantAdminDto,
  InviteAdminDto,
  InviteAdminResultDto,
  RestaurantDocumentsDto,
  RestaurantStatusDto,
  RestaurantTermsDto,
  RiderDocumentsDto,
  RiderKycDto,
} from './admin.dto';

@Injectable()
export class AdminAccountsService {
  private readonly logger = new Logger(AdminAccountsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly pool: RiderPool,
    private readonly cache: CatalogCache,
    private readonly storage: StorageService,
  ) {}

  // ── Restaurants ─────────────────────────────────────────────────────────
  async restaurants(q: AdminRestaurantsQueryDto) {
    const rows = await this.db
      .selectFrom('restaurants')
      .selectAll()
      .$if(!!q.status, (b) => b.where('status', '=', q.status!))
      .$if(!!q.q, (b) => b.where('name', 'ilike', `%${q.q}%`))
      .$if(!!q.cursor, (b) => b.where('created_at', '<', new Date(q.cursor!)))
      .orderBy('created_at', 'desc')
      .limit(q.limit + 1)
      .execute();
    const page = rows.slice(0, q.limit);
    return {
      items: page.map(toAdminRestaurant),
      nextCursor: rows.length > q.limit ? page[page.length - 1].created_at.toISOString() : null,
    };
  }

  async restaurant(id: string) {
    const r = await this.db
      .selectFrom('restaurants')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!r) throw AppError.notFound('Restaurant');
    return toAdminRestaurant(r);
  }

  async setRestaurantStatus(id: string, actorId: string, input: RestaurantStatusDto) {
    const before = await this.restaurant(id);
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('restaurants')
        .set({
          status: input.status,
          ...(input.status === 'active'
            ? { is_open: false, rejection_reason: null, verified_at: new Date(), verified_by: actorId }
            : { is_open: false, rejection_reason: input.reason ?? null }),
        })
        .where('id', '=', id)
        .execute();
      await this.audit.record(tx, {
        actorId,
        action: 'restaurant.status',
        entityType: 'restaurant',
        entityId: id,
        before: { status: before.status },
        after: input,
      });
      await this.outbox.enqueue(tx, 'push.restaurant', {
        restaurantId: id,
        message: {
          title:
            input.status === 'active'
              ? 'Your restaurant is live on Bocardo!'
              : input.status === 'rejected'
                ? 'Action Required: Restaurant Application'
                : `Restaurant ${input.status}`,
          body:
            input.status === 'active'
              ? 'Switch on "Accepting orders" to start receiving orders.'
              : (input.reason ?? 'Please check your application details in the partner app.'),
          data: { type: 'account_status', status: input.status },
        },
      });
    });
    await this.cache.invalidateMenu(id);
    return this.restaurant(id);
  }

  async getRestaurantDocuments(id: string): Promise<RestaurantDocumentsDto> {
    const r = await this.db
      .selectFrom('restaurants')
      .select([
        'fssai_document_path',
        'pan_document_path',
        'gst_document_path',
        'bank_cheque_document_path',
      ])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!r) throw AppError.notFound('Restaurant');
    const [fssaiUrl, panUrl, gstUrl, chequeUrl] = await Promise.all([
      r.fssai_document_path ? this.storage.signedUrl('kyc-documents', r.fssai_document_path, 3600) : null,
      r.pan_document_path ? this.storage.signedUrl('kyc-documents', r.pan_document_path, 3600) : null,
      r.gst_document_path ? this.storage.signedUrl('kyc-documents', r.gst_document_path, 3600) : null,
      r.bank_cheque_document_path ? this.storage.signedUrl('kyc-documents', r.bank_cheque_document_path, 3600) : null,
    ]);
    return { fssaiUrl, panUrl, gstUrl, chequeUrl };
  }

  async setRestaurantTerms(id: string, actorId: string, input: RestaurantTermsDto) {
    const before = await this.restaurant(id);
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('restaurants')
        .set({
          ...(input.commissionBps !== undefined && { commission_bps: input.commissionBps }),
          ...(input.deliveryRadiusM !== undefined && { delivery_radius_m: input.deliveryRadiusM }),
        })
        .where('id', '=', id)
        .execute();
      await this.audit.record(tx, {
        actorId,
        action: 'restaurant.terms',
        entityType: 'restaurant',
        entityId: id,
        before: { commissionBps: before.commissionBps, deliveryRadiusM: before.deliveryRadiusM },
        after: input,
      });
    });
    return this.restaurant(id);
  }

  // ── Riders ──────────────────────────────────────────────────────────────
  private ridersQuery() {
    return this.db
      .selectFrom('riders as r')
      .innerJoin('profiles as p', 'p.id', 'r.id')
      .selectAll('r')
      .select(['p.full_name', 'p.phone']);
  }

  async riders(q: AdminRidersQueryDto) {
    const rows = await this.ridersQuery()
      .$if(!!q.kycStatus, (b) => b.where('r.kyc_status', '=', q.kycStatus!))
      .$if(q.online !== undefined, (b) => b.where('r.is_online', '=', q.online!))
      .$if(!!q.q, (b) =>
        b.where((eb) =>
          eb.or([
            eb('p.full_name', 'ilike', `%${q.q}%`),
            eb('p.phone', 'like', `%${q.q!.replace(/\D/g, '')}%`),
          ]),
        ),
      )
      .$if(!!q.cursor, (b) => b.where('r.created_at', '<', new Date(q.cursor!)))
      .orderBy('r.created_at', 'desc')
      .limit(q.limit + 1)
      .execute();
    const page = rows.slice(0, q.limit);
    return {
      items: page.map(toAdminRider),
      nextCursor: rows.length > q.limit ? page[page.length - 1].created_at.toISOString() : null,
    };
  }

  async rider(id: string) {
    const r = await this.ridersQuery().where('r.id', '=', id).executeTakeFirst();
    if (!r) throw AppError.notFound('Rider');
    return toAdminRider(r);
  }

  async setRiderKyc(id: string, actorId: string, input: RiderKycDto) {
    const before = await this.rider(id);
    if (input.status !== 'approved' && before.currentOrderId) {
      throw AppError.conflict('RIDER_ON_DELIVERY', 'Reassign the rider’s current order first');
    }
    const rider = await this.db.transaction().execute(async (tx) => {
      const updated = await tx
        .updateTable('riders')
        .set({
          kyc_status: input.status,
          ...(input.status === 'approved'
            ? { rejection_reason: null, verified_at: new Date(), verified_by: actorId }
            : {
                is_online: false,
                rejection_reason: input.reason ?? null,
                ...(input.status === 'rejected' ? { verified_at: new Date(), verified_by: actorId } : {}),
              }),
        })
        .where('id', '=', id)
        .returning(['city_id'])
        .executeTakeFirstOrThrow();
      await this.audit.record(tx, {
        actorId,
        action: 'rider.kyc',
        entityType: 'rider',
        entityId: id,
        before: { kycStatus: before.kycStatus },
        after: input,
      });
      await this.outbox.enqueue(tx, 'push.user', {
        userId: id,
        app: 'rider',
        message: {
          title:
            input.status === 'approved'
              ? 'You are approved!'
              : input.status === 'rejected'
                ? 'Action Required: Rider Application'
                : `Account ${input.status}`,
          body:
            input.status === 'approved'
              ? 'Go online to start receiving delivery requests.'
              : (input.reason ?? 'Contact rider support for details.'),
          data: { type: 'account_status', status: input.status },
        },
      });
      return updated;
    });
    if (input.status !== 'approved' && rider.city_id) await this.pool.goOffline(id, rider.city_id);
    return this.rider(id);
  }

  async getRiderDocuments(id: string): Promise<RiderDocumentsDto> {
    const r = await this.db
      .selectFrom('riders')
      .select([
        'aadhaar_front_path',
        'aadhaar_back_path',
        'pan_card_path',
        'license_front_path',
        'license_back_path',
        'rc_document_path',
        'bank_cheque_document_path',
      ])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!r) throw AppError.notFound('Rider');
    const [
      aadhaarFrontUrl,
      aadhaarBackUrl,
      panCardUrl,
      licenseFrontUrl,
      licenseBackUrl,
      rcDocumentUrl,
      chequeUrl,
    ] = await Promise.all([
      r.aadhaar_front_path ? this.storage.signedUrl('kyc-documents', r.aadhaar_front_path, 3600) : null,
      r.aadhaar_back_path ? this.storage.signedUrl('kyc-documents', r.aadhaar_back_path, 3600) : null,
      r.pan_card_path ? this.storage.signedUrl('kyc-documents', r.pan_card_path, 3600) : null,
      r.license_front_path ? this.storage.signedUrl('kyc-documents', r.license_front_path, 3600) : null,
      r.license_back_path ? this.storage.signedUrl('kyc-documents', r.license_back_path, 3600) : null,
      r.rc_document_path ? this.storage.signedUrl('kyc-documents', r.rc_document_path, 3600) : null,
      r.bank_cheque_document_path ? this.storage.signedUrl('kyc-documents', r.bank_cheque_document_path, 3600) : null,
    ]);
    return {
      aadhaarFrontUrl,
      aadhaarBackUrl,
      panCardUrl,
      licenseFrontUrl,
      licenseBackUrl,
      rcDocumentUrl,
      chequeUrl,
    };
  }

  // ── Users & admins ──────────────────────────────────────────────────────
  async users(q: AdminUsersQueryDto) {
    const rows = await this.db
      .selectFrom('profiles as p')
      .selectAll('p')
      .select(
        sql<number>`(select count(*) from orders o where o.customer_id = p.id)`.as('order_count'),
      )
      .$if(!!q.q, (b) =>
        b.where((eb) =>
          eb.or([
            eb('p.full_name', 'ilike', `%${q.q}%`),
            eb('p.email', 'ilike', `%${q.q}%`),
            eb('p.phone', 'like', `%${q.q!.replace(/\D/g, '') || q.q}%`),
          ]),
        ),
      )
      .$if(!!q.cursor, (b) => b.where('p.created_at', '<', new Date(q.cursor!)))
      .orderBy('p.created_at', 'desc')
      .limit(q.limit + 1)
      .execute();
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((p) => ({
        id: p.id,
        fullName: p.full_name,
        phone: p.phone,
        email: p.email,
        roles: p.roles,
        adminRole: p.admin_role,
        isBlocked: p.is_blocked,
        orderCount: Number(p.order_count),
        createdAt: p.created_at.toISOString(),
      })),
      nextCursor: rows.length > q.limit ? page[page.length - 1].created_at.toISOString() : null,
    };
  }

  /** Blocked users are rejected by the auth guard on their next token refresh. */
  async setBlocked(userId: string, actorId: string, blocked: boolean, reason?: string) {
    if (userId === actorId)
      throw AppError.badRequest('CANNOT_BLOCK_SELF', 'You cannot block yourself');
    await this.db.transaction().execute(async (tx) => {
      const res = await tx
        .updateTable('profiles')
        .set({ is_blocked: blocked })
        .where('id', '=', userId)
        .executeTakeFirst();
      if (Number(res.numUpdatedRows) === 0) throw AppError.notFound('User');
      await this.audit.record(tx, {
        actorId,
        action: blocked ? 'user.block' : 'user.unblock',
        entityType: 'user',
        entityId: userId,
        after: { reason },
      });
    });
    forgetAdminRole(userId);
  }

  /** super_admin only: grant/revoke admin access by email or phone. */
  async grantAdmin(actorId: string, input: GrantAdminDto) {
    if (!input.userId && !input.email && !input.phone)
      throw AppError.badRequest('IDENTIFIER_REQUIRED', 'Provide a user id, email or phone');
    let profile: { id: string; roles: string[]; admin_role: AdminRole | null } | undefined;

    if (input.userId) {
      profile = await this.db
        .selectFrom('profiles')
        .select(['id', 'roles', 'admin_role'])
        .where('id', '=', input.userId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();
    } else if (input.email) {
      // Resolve the Supabase identity, not the user-editable profiles.email, and
      // require a verified, unique address.
      const rows = await sql<{
        id: string;
        roles: string[];
        admin_role: AdminRole | null;
      }>`
        select p.id, p.roles, p.admin_role
        from public.profiles p
        join auth.users u on u.id = p.id
        where lower(u.email) = lower(${input.email})
          and u.email_confirmed_at is not null
        limit 2
      `.execute(this.db);
      if (rows.rows.length > 1)
        throw AppError.conflict(
          'AMBIGUOUS_ACCOUNT',
          'More than one verified account has this email; grant by user id instead',
        );
      profile = rows.rows[0];
    } else if (input.phone) {
      const digits = input.phone.replace(/\D/g, '');
      const rows = await this.db
        .selectFrom('profiles')
        .select(['id', 'roles', 'admin_role'])
        .where('phone', 'in', [digits, `+${digits}`])
        .limit(2)
        .execute();
      if (rows.length > 1)
        throw AppError.conflict(
          'AMBIGUOUS_ACCOUNT',
          'More than one account has this phone number',
        );
      profile = rows[0];
    }

    if (!profile) throw AppError.notFound('User (they must sign in once first)');
    const typedProfile = profile as { id: string; roles: string[]; admin_role: AdminRole | null };
    if (profile.id === actorId && input.adminRole !== 'super_admin' && typedProfile.admin_role === 'super_admin')
      throw AppError.badRequest(
        'CANNOT_DEMOTE_SELF',
        'You cannot remove your own super admin access',
      );

    // Never remove or demote the last super admin: the console would become unmanageable.
    if (typedProfile.admin_role === 'super_admin' && input.adminRole !== 'super_admin') {
      const remaining = await this.db
        .selectFrom('profiles')
        .select((eb) => eb.fn.countAll<number>().as('count'))
        .where('admin_role', '=', 'super_admin')
        .where('id', '!=', profile.id)
        .where('deleted_at', 'is', null)
        .executeTakeFirstOrThrow();
      if (Number(remaining.count) === 0)
        throw AppError.conflict('LAST_SUPER_ADMIN', 'At least one super admin must remain');
    }

    const roles = input.adminRole
      ? [...new Set([...typedProfile.roles, 'admin'])]
      : typedProfile.roles.filter((r) => r !== 'admin');
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('profiles')
        .set({ roles, admin_role: input.adminRole as AdminRole | null })
        .where('id', '=', profile!.id)
        .execute();
      await this.audit.record(tx, {
        actorId,
        action: 'admin.grant',
        entityType: 'user',
        entityId: profile!.id,
        before: { adminRole: typedProfile.admin_role },
        after: { adminRole: input.adminRole },
      });
    });
    forgetAdminRole(profile.id);
    return { userId: profile.id, adminRole: input.adminRole };
  }

  /** Everyone with console access, with sign-in and MFA state for the access review. */
  async listAdmins(): Promise<AdminAccountListDto> {
    const rows = await sql<{
      id: string;
      full_name: string | null;
      email: string | null;
      phone: string | null;
      admin_role: AdminRole;
      created_at: Date;
      last_sign_in_at: Date | null;
      mfa: boolean;
    }>`
      select p.id, p.full_name, coalesce(u.email, p.email) as email, p.phone, p.admin_role,
             p.created_at, u.last_sign_in_at,
             exists (select 1 from auth.mfa_factors f
                     where f.user_id = p.id and f.status = 'verified') as mfa
      from public.profiles p
      left join auth.users u on u.id = p.id
      where p.admin_role is not null and 'admin' = any(p.roles) and p.deleted_at is null
      order by p.admin_role, p.created_at
    `.execute(this.db);
    return rows.rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      email: r.email,
      phone: r.phone,
      adminRole: r.admin_role,
      mfaEnabled: !!r.mfa,
      lastSignInAt: r.last_sign_in_at ? new Date(r.last_sign_in_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  /**
   * Gives someone console access by email. An existing account is promoted; otherwise a confirmed
   * email login is created with a one-time temporary password (shown once to the inviter).
   */
  async inviteAdmin(actorId: string, input: InviteAdminDto): Promise<InviteAdminResultDto> {
    const existing = await sql<{ id: string }>`
      select u.id from auth.users u where lower(u.email) = lower(${input.email}) limit 1
    `.execute(this.db);
    if (existing.rows[0]) {
      await this.db
        .updateTable('profiles')
        .set({ full_name: sql`coalesce(full_name, ${input.fullName})` })
        .where('id', '=', existing.rows[0].id)
        .execute();
      const res = await this.grantAdmin(actorId, {
        userId: existing.rows[0].id,
        adminRole: input.adminRole,
      });
      return { userId: res.userId, adminRole: input.adminRole, temporaryPassword: null };
    }

    if (!this.env.SUPABASE_SERVICE_ROLE_KEY)
      throw AppError.unprocessable(
        'AUTH_ADMIN_UNAVAILABLE',
        'Creating logins needs SUPABASE_SERVICE_ROLE_KEY on the API',
      );
    const temporaryPassword = `Bc-${randomBytes(9).toString('base64url')}9!`;
    const res = await fetch(`${this.env.SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: this.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        email: input.email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: { full_name: input.fullName },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      this.logger.warn(`admin invite failed: ${res.status} ${await res.text()}`);
      throw new AppError(502, 'INVITE_FAILED', 'Could not create the login, please try again');
    }
    const created = (await res.json()) as { id: string };
    // the auth trigger creates the profile row; make sure it exists before promoting
    await this.db
      .insertInto('profiles')
      .values({ id: created.id, email: input.email, full_name: input.fullName, roles: ['customer'] })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    await this.grantAdmin(actorId, { userId: created.id, adminRole: input.adminRole });
    return { userId: created.id, adminRole: input.adminRole, temporaryPassword };
  }
}

export function toAdminRestaurant(r: Restaurant): AdminRestaurantDto {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    isOpen: r.is_open,
    cuisines: r.cuisines,
    addressLine: r.address_line,
    phone: r.phone,
    email: r.email,
    cityId: r.city_id,
    zoneId: r.zone_id,
    lat: r.lat,
    lng: r.lng,
    ratingAvg: Math.round(r.rating_avg * 10) / 10,
    ratingCount: r.rating_count,
    commissionBps: r.commission_bps,
    deliveryRadiusM: r.delivery_radius_m,
    ownerName: r.owner_name,
    ownerPhone: r.owner_phone,
    ownerEmail: r.owner_email,
    fssaiLicense: r.fssai_license,
    fssaiExpiryDate: r.fssai_expiry_date ? new Date(r.fssai_expiry_date).toISOString().slice(0, 10) : null,
    fssaiDocumentPath: r.fssai_document_path,
    panNumber: r.pan_number,
    panDocumentPath: r.pan_document_path,
    gstin: r.gstin,
    gstDocumentPath: r.gst_document_path,
    legalEntityName: r.legal_entity_name,
    bankAccountNumber: r.bank_account_number,
    bankIfsc: r.bank_ifsc,
    bankBeneficiaryName: r.bank_beneficiary_name,
    bankName: r.bank_name,
    bankChequeDocumentPath: r.bank_cheque_document_path,
    rejectionReason: r.rejection_reason,
    verifiedAt: iso(r.verified_at),
    verifiedBy: r.verified_by,
    lastHeartbeatAt: iso(r.last_heartbeat_at),
    createdAt: r.created_at.toISOString(),
  };
}

type RiderRow = Awaited<
  ReturnType<ReturnType<AdminAccountsService['ridersQuery']>['executeTakeFirstOrThrow']>
>;

function toAdminRider(r: RiderRow): AdminRiderDto {
  return {
    id: r.id,
    name: r.full_name,
    phone: r.phone,
    vehicleType: r.vehicle_type,
    vehicleNumber: r.vehicle_number,
    licenseNumber: r.license_number,
    licenseExpiryDate: r.license_expiry_date ? new Date(r.license_expiry_date).toISOString().slice(0, 10) : null,
    licenseFrontPath: r.license_front_path,
    licenseBackPath: r.license_back_path,
    rcNumber: r.rc_number,
    rcDocumentPath: r.rc_document_path,
    insurancePolicyNumber: r.insurance_policy_number,
    insuranceExpiryDate: r.insurance_expiry_date ? new Date(r.insurance_expiry_date).toISOString().slice(0, 10) : null,
    dob: r.dob ? new Date(r.dob).toISOString().slice(0, 10) : null,
    gender: r.gender,
    currentAddress: r.current_address,
    emergencyContactName: r.emergency_contact_name,
    emergencyContactPhone: r.emergency_contact_phone,
    emergencyContactRelation: r.emergency_contact_relation,
    aadhaarNumber: r.aadhaar_number,
    aadhaarFrontPath: r.aadhaar_front_path,
    aadhaarBackPath: r.aadhaar_back_path,
    panNumber: r.pan_number,
    panCardPath: r.pan_card_path,
    bankAccountNumber: r.bank_account_number,
    bankIfsc: r.bank_ifsc,
    bankBeneficiaryName: r.bank_beneficiary_name,
    bankName: r.bank_name,
    bankChequeDocumentPath: r.bank_cheque_document_path,
    rejectionReason: r.rejection_reason,
    verifiedAt: iso(r.verified_at),
    verifiedBy: r.verified_by,
    kycStatus: r.kyc_status,
    isOnline: r.is_online,
    currentOrderId: r.current_order_id,
    cashInHandPaise: r.cash_in_hand_paise,
    cashLimitPaise: r.cash_limit_paise,
    ratingAvg: Math.round(r.rating_avg * 10) / 10,
    acceptanceRate: r.offers_received
      ? Math.round((r.offers_accepted / r.offers_received) * 100) / 100
      : 1,
    flagsCount: r.flags_count,
    lastSeenAt: iso(r.last_seen_at),
    createdAt: r.created_at.toISOString(),
  };
}
