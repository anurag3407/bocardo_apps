import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { iso, parseIsoDateOnly } from '../../common/http/schemas';
import { DB, type Db, type Tx } from '../../infra/database/database';
import type { Order } from '../../infra/database/db.types';
import { RealtimePublisher, topics } from '../../infra/realtime/realtime-publisher';
import { StorageService } from '../../infra/storage/storage.service';
import { AuditService } from '../../platform/audit/audit.service';
import { AppConfigService } from '../../platform/config/app-config.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { RiderPool } from '../dispatch/rider-pool.service';
import { verifyDeliveryOtp } from '../orders/domain/delivery-otp';
import { ACTIVE_ORDER_STATUSES } from '../orders/domain/order-state-machine';
import { OrderWorkflow } from '../orders/order-workflow.service';
import { UsersService } from '../users/users.service';
import { ZonesService } from '../zones/zones.service';
import type {
  RiderApplyDto,
  RiderOrderDto,
  RiderProfileDto,
  RiderResubmitDto,
  SosDto,
} from './riders.dto';

type DeliveryProofInput = { path: string; lat?: number; lng?: number };

/** Customer must have been unreachable at the door for this long before "undeliverable". */
const DOORSTEP_WAIT_MS = 10 * 60 * 1000;

@Injectable()
export class RidersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly users: UsersService,
    private readonly zones: ZonesService,
    private readonly pool: RiderPool,
    private readonly dispatch: DispatchService,
    private readonly workflow: OrderWorkflow,
    private readonly realtime: RealtimePublisher,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
  ) {}

  async apply(userId: string, input: RiderApplyDto): Promise<RiderProfileDto> {
    // Check if rider already exists
    const existing = await this.db
      .selectFrom('riders')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirst();

    if (existing && existing.kyc_status === 'approved') {
      throw AppError.conflict('ALREADY_APPROVED', 'Your rider account is already approved');
    }

    if (input.vehicleType !== 'bicycle') {
      if (!input.vehicleNumber) {
        throw AppError.badRequest('VEHICLE_NUMBER_REQUIRED', 'Vehicle registration number is required for motorized vehicles');
      }
      if (!input.licenseNumber) {
        throw AppError.badRequest('LICENSE_NUMBER_REQUIRED', 'Driving licence number is required for motorized vehicles');
      }
    }

    await this.verifyKycDocuments(userId, [
      input.aadhaarFrontPath,
      input.aadhaarBackPath,
      input.panCardPath,
      input.licenseFrontPath,
      input.licenseBackPath,
      input.rcDocumentPath,
      input.bankChequeDocumentPath,
    ]);

    if (existing) {
      // Re-submitting existing application
      await this.resubmit(userId, input);
      return this.profile(userId);
    }

    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('profiles')
        .set({ full_name: input.fullName })
        .where('id', '=', userId)
        .execute();

      await tx
        .insertInto('riders')
        .values({
          id: userId,
          vehicle_type: input.vehicleType,
          vehicle_number: input.vehicleNumber ?? null,
          license_number: input.licenseNumber ?? null,
          license_expiry_date: input.licenseExpiryDate
            ? parseIsoDateOnly(input.licenseExpiryDate, 'Driving licence expiry date')
            : null,
          license_front_path: input.licenseFrontPath ?? null,
          license_back_path: input.licenseBackPath ?? null,
          rc_number: input.vehicleNumber ?? null,
          rc_document_path: input.rcDocumentPath ?? null,
          insurance_policy_number: input.insurancePolicyNumber ?? null,
          insurance_expiry_date: input.insuranceExpiryDate
            ? parseIsoDateOnly(input.insuranceExpiryDate, 'Insurance expiry date')
            : null,
          dob: parseIsoDateOnly(input.dob, 'Date of birth'),
          gender: input.gender ?? null,
          current_address: input.currentAddress,
          emergency_contact_name: input.emergencyContactName,
          emergency_contact_phone: input.emergencyContactPhone,
          emergency_contact_relation: input.emergencyContactRelation,
          aadhaar_number: input.aadhaarNumber ?? null,
          aadhaar_front_path: input.aadhaarFrontPath ?? null,
          aadhaar_back_path: input.aadhaarBackPath ?? null,
          pan_number: input.panNumber ?? null,
          pan_card_path: input.panCardPath ?? null,
          bank_account_number: input.bankAccountNumber,
          bank_ifsc: input.bankIfsc,
          bank_beneficiary_name: input.bankBeneficiaryName,
          bank_name: input.bankName,
          bank_cheque_document_path: input.bankChequeDocumentPath ?? null,
          kyc_status: 'pending',
          rejection_reason: null,
          submitted_at: new Date(),
        })
        .execute();

      await this.users.addRole(userId, 'rider', tx);
    });
    await this.notifyAdmins(userId, input.fullName ?? null, false);
    return this.profile(userId);
  }

  /** Lights up the console's approvals inbox; best effort. */
  private async notifyAdmins(riderId: string, name: string | null, resubmitted: boolean) {
    const payload = { kind: 'rider', id: riderId, name, resubmitted, at: new Date().toISOString() };
    await this.realtime
      .publish({ topic: topics.adminApprovals, event: 'application_submitted', payload })
      .catch(() => undefined);
  }

  async resubmit(userId: string, input: RiderResubmitDto): Promise<RiderProfileDto> {
    const existing = await this.db
      .selectFrom('riders')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!existing) throw AppError.notFound('Rider profile');

    if (existing.kyc_status === 'approved') {
      throw AppError.conflict('ALREADY_APPROVED', 'Your rider account is already approved');
    }

    await this.verifyKycDocuments(userId, [
      input.aadhaarFrontPath,
      input.aadhaarBackPath,
      input.panCardPath,
      input.licenseFrontPath,
      input.licenseBackPath,
      input.rcDocumentPath,
      input.bankChequeDocumentPath,
    ]);

    await this.db.transaction().execute(async (tx) => {
      if (input.fullName) {
        await tx
          .updateTable('profiles')
          .set({ full_name: input.fullName })
          .where('id', '=', userId)
          .execute();
      }

      await tx
        .updateTable('riders')
        .set({
          ...(input.vehicleType !== undefined && { vehicle_type: input.vehicleType }),
          ...(input.vehicleNumber !== undefined && { vehicle_number: input.vehicleNumber }),
          ...(input.licenseNumber !== undefined && { license_number: input.licenseNumber }),
          ...(input.licenseExpiryDate !== undefined && {
            license_expiry_date: input.licenseExpiryDate
              ? parseIsoDateOnly(input.licenseExpiryDate, 'Driving licence expiry date')
              : null,
          }),
          ...(input.licenseFrontPath !== undefined && { license_front_path: input.licenseFrontPath }),
          ...(input.licenseBackPath !== undefined && { license_back_path: input.licenseBackPath }),
          ...(input.rcDocumentPath !== undefined && { rc_document_path: input.rcDocumentPath }),
          ...(input.insurancePolicyNumber !== undefined && {
            insurance_policy_number: input.insurancePolicyNumber,
          }),
          ...(input.insuranceExpiryDate !== undefined && {
            insurance_expiry_date: input.insuranceExpiryDate
              ? parseIsoDateOnly(input.insuranceExpiryDate, 'Insurance expiry date')
              : null,
          }),
          ...(input.dob !== undefined && {
            dob: input.dob ? parseIsoDateOnly(input.dob, 'Date of birth') : null,
          }),
          ...(input.gender !== undefined && { gender: input.gender }),
          ...(input.currentAddress !== undefined && { current_address: input.currentAddress }),
          ...(input.emergencyContactName !== undefined && {
            emergency_contact_name: input.emergencyContactName,
          }),
          ...(input.emergencyContactPhone !== undefined && {
            emergency_contact_phone: input.emergencyContactPhone,
          }),
          ...(input.emergencyContactRelation !== undefined && {
            emergency_contact_relation: input.emergencyContactRelation,
          }),
          ...(input.aadhaarNumber !== undefined && { aadhaar_number: input.aadhaarNumber }),
          ...(input.aadhaarFrontPath !== undefined && { aadhaar_front_path: input.aadhaarFrontPath }),
          ...(input.aadhaarBackPath !== undefined && { aadhaar_back_path: input.aadhaarBackPath }),
          ...(input.panNumber !== undefined && { pan_number: input.panNumber }),
          ...(input.panCardPath !== undefined && { pan_card_path: input.panCardPath }),
          ...(input.bankAccountNumber !== undefined && { bank_account_number: input.bankAccountNumber }),
          ...(input.bankIfsc !== undefined && { bank_ifsc: input.bankIfsc }),
          ...(input.bankBeneficiaryName !== undefined && {
            bank_beneficiary_name: input.bankBeneficiaryName,
          }),
          ...(input.bankName !== undefined && { bank_name: input.bankName }),
          ...(input.bankChequeDocumentPath !== undefined && {
            bank_cheque_document_path: input.bankChequeDocumentPath,
          }),
          kyc_status: 'pending',
          rejection_reason: null,
          submitted_at: new Date(),
        })
        .where('id', '=', userId)
        .execute();
    });

    await this.notifyAdmins(userId, input.fullName ?? null, true);
    return this.profile(userId);
  }

  async profile(riderId: string): Promise<RiderProfileDto> {
    const r = await this.db
      .selectFrom('riders as r')
      .innerJoin('profiles as p', 'p.id', 'r.id')
      .selectAll('r')
      .select(['p.full_name', 'p.phone'])
      .where('r.id', '=', riderId)
      .executeTakeFirst();
    if (!r) throw AppError.notFound('Rider profile');
    return {
      id: r.id,
      fullName: r.full_name,
      phone: r.phone,
      kycStatus: r.kyc_status,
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
      aadhaarNumber: r.aadhaar_number ? `••••••••${r.aadhaar_number.slice(-4)}` : null,
      aadhaarFrontPath: r.aadhaar_front_path,
      aadhaarBackPath: r.aadhaar_back_path,
      panNumber: r.pan_number,
      panCardPath: r.pan_card_path,
      bankAccountNumber: r.bank_account_number ? `••••${r.bank_account_number.slice(-4)}` : null,
      bankIfsc: r.bank_ifsc,
      bankBeneficiaryName: r.bank_beneficiary_name,
      bankName: r.bank_name,
      bankChequeDocumentPath: r.bank_cheque_document_path,
      rejectionReason: r.rejection_reason,
      verifiedAt: r.verified_at ? r.verified_at.toISOString() : null,
      isOnline: r.is_online,
      currentOrderId: r.current_order_id,
      cashInHandPaise: r.cash_in_hand_paise,
      cashLimitPaise: r.cash_limit_paise,
      ratingAvg: Math.round(r.rating_avg * 10) / 10,
      acceptanceRate: r.offers_received
        ? Math.round((r.offers_accepted / r.offers_received) * 100) / 100
        : 1,
    };
  }

  async goOnline(riderId: string, lat: number, lng: number) {
    const rider = await this.db
      .selectFrom('riders')
      .selectAll()
      .where('id', '=', riderId)
      .executeTakeFirst();
    if (!rider) throw AppError.notFound('Rider profile');
    if (rider.kyc_status !== 'approved')
      throw AppError.forbidden('Your documents are still being verified');
    const zone = await this.zones.locate(lat, lng);
    if (!zone)
      throw AppError.unprocessable(
        'OUTSIDE_SERVICE_AREA',
        'You are outside Bocardo delivery areas',
      );

    // Moving city must not leave stale membership in the previous city's
    // GEO/idle sets (a cross-city offer with a huge payout).
    if (rider.city_id && rider.city_id !== zone.city_id) {
      await this.pool.goOffline(riderId, rider.city_id).catch(() => undefined);
    }

    const enabled = await this.db
      .updateTable('riders')
      .set({
        is_online: true,
        city_id: zone.city_id,
        last_lat: lat,
        last_lng: lng,
        last_seen_at: new Date(),
      })
      .where('id', '=', riderId)
      .where('kyc_status', '=', 'approved')
      .returning('id')
      .executeTakeFirst();
    if (!enabled) throw AppError.forbidden('This rider profile is not active');
    await this.pool.goOnline(
      riderId,
      zone.city_id,
      { lat, lng, heading: null, speedMps: null, at: new Date().toISOString() },
      rider.current_order_id !== null,
    );
    if (rider.current_order_id === null) {
      void this.dispatch.wakeCity(zone.city_id).catch(() => undefined);
    }
    return this.profile(riderId);
  }

  async goOffline(riderId: string) {
    const rider = await this.db
      .selectFrom('riders')
      .select(['current_order_id', 'city_id'])
      .where('id', '=', riderId)
      .executeTakeFirst();
    if (!rider) throw AppError.notFound('Rider profile');
    if (rider.current_order_id)
      throw AppError.conflict(
        'ACTIVE_ORDER',
        'Complete your current delivery before going offline',
      );
    await this.db
      .updateTable('riders')
      .set({ is_online: false })
      .where('id', '=', riderId)
      .execute();
    if (rider.city_id) await this.pool.goOffline(riderId, rider.city_id);
    return this.profile(riderId);
  }

  /** Recovers the offer screen if the app was killed or the push was missed. */
  async currentOffer(riderId: string) {
    const offer = await this.db
      .selectFrom('rider_offers as f')
      .innerJoin('orders as o', 'o.id', 'f.order_id')
      .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
      .select([
        'f.id',
        'f.order_id',
        'f.distance_m',
        'f.payout_paise',
        'f.expires_at',
        'o.short_code',
        'o.pickup_lat',
        'o.pickup_lng',
        'o.drop_lat',
        'o.drop_lng',
        'o.distance_m as trip_distance_m',
        'o.payment_method',
        'o.total_paise',
        'r.name as restaurant_name',
        'r.address_line',
      ])
      .where('f.rider_id', '=', riderId)
      .where('f.status', '=', 'pending')
      .where('f.expires_at', '>', new Date())
      .orderBy('f.created_at', 'desc')
      .executeTakeFirst();
    if (!offer) return { offer: null };
    return {
      offer: {
        offerId: offer.id,
        orderId: offer.order_id,
        shortCode: offer.short_code,
        restaurantName: offer.restaurant_name,
        restaurantAddress: offer.address_line,
        pickup: { lat: offer.pickup_lat, lng: offer.pickup_lng },
        drop: { lat: offer.drop_lat, lng: offer.drop_lng },
        pickupDistanceM: offer.distance_m,
        tripDistanceM: offer.trip_distance_m,
        payoutPaise: offer.payout_paise,
        isCod: offer.payment_method === 'cod',
        collectPaise: offer.payment_method === 'cod' ? offer.total_paise : 0,
        expiresAt: offer.expires_at.toISOString(),
      },
    };
  }

  async acceptOffer(riderId: string, offerId: string) {
    const order = await this.dispatch.acceptOffer(riderId, offerId);
    return this.orderView(riderId, order.id, order);
  }

  rejectOffer(riderId: string, offerId: string, reason?: string) {
    return this.dispatch.rejectOffer(riderId, offerId, reason);
  }

  async activeOrder(riderId: string) {
    const rider = await this.db
      .selectFrom('riders')
      .select('current_order_id')
      .where('id', '=', riderId)
      .executeTakeFirst();
    return {
      order: rider?.current_order_id ? await this.orderView(riderId, rider.current_order_id) : null,
    };
  }

  async history(riderId: string, cursor: string | undefined, limit: number) {
    let q = this.db
      .selectFrom('orders as o')
      .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
      .selectAll('o')
      .select([
        'r.id as rest_id',
        'r.name as rest_name',
        'r.phone as rest_phone',
        'r.address_line as rest_address_line',
        'r.lat as rest_lat',
        'r.lng as rest_lng',
      ])
      .where('o.rider_id', '=', riderId)
      .orderBy('o.created_at', 'desc')
      .limit(limit + 1);
    if (cursor) q = q.where('o.created_at', '<', new Date(cursor));
    const rows = await q.execute();
    const page = rows.slice(0, limit);
    if (!page.length) return { items: [], nextCursor: null };

    const orderIds = page.map((r) => r.id);
    const [itemRows, offerRows, delivery] = await Promise.all([
      this.db
        .selectFrom('order_items')
        .select(['order_id', 'name', 'variant_name', 'quantity'])
        .where('order_id', 'in', orderIds)
        .execute(),
      this.db
        .selectFrom('rider_offers')
        .select(['order_id', 'payout_paise'])
        .where('order_id', 'in', orderIds)
        .where('rider_id', '=', riderId)
        .where('status', '=', 'accepted')
        .execute(),
      this.deliveryConfig(),
    ]);

    const itemsByOrder = new Map<
      string,
      { name: string; variant_name: string | null; quantity: number }[]
    >();
    for (const item of itemRows) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }
    const payoutByOrder = new Map(offerRows.map((o) => [o.order_id, o.payout_paise]));

    return {
      items: page.map((row) =>
        this.toRiderOrderDto(
          row,
          {
            id: row.rest_id,
            name: row.rest_name,
            phone: row.rest_phone,
            address_line: row.rest_address_line,
            lat: row.rest_lat,
            lng: row.rest_lng,
          },
          itemsByOrder.get(row.id) ?? [],
          payoutByOrder.get(row.id) ?? 0,
          delivery.proofPhotoRequired,
        ),
      ),
      nextCursor: rows.length > limit ? page[page.length - 1].created_at.toISOString() : null,
    };
  }

  // ── Trip actions ──────────────────────────────────────────────────────────
  async arrivedAtRestaurant(riderId: string, orderId: string) {
    const updated = await this.workflow.run(async (tx) => {
      const locked = await this.lockAssigned(tx, riderId, orderId);
      return this.workflow.setDispatch(tx, {
        orderId,
        to: 'AT_RESTAURANT',
        from: ['ASSIGNED'],
        actor: { type: 'rider', id: riderId },
        lockedOrder: locked,
      });
    });
    return this.orderView(riderId, orderId, updated);
  }

  async pickedUp(riderId: string, orderId: string) {
    const updated = await this.workflow.run(async (tx) => {
      const locked = await this.lockAssigned(tx, riderId, orderId);
      const actor = { type: 'rider' as const, id: riderId };
      const transitioned = await this.workflow.transition(tx, {
        orderId,
        to: 'PICKED_UP',
        from: ['ACCEPTED', 'READY'],
        actor,
        lockedOrder: locked,
      });
      return this.workflow.setDispatch(tx, {
        orderId,
        to: 'PICKED',
        from: ['ASSIGNED', 'AT_RESTAURANT'],
        actor,
        lockedOrder: transitioned,
      });
    });
    return this.orderView(riderId, orderId, updated);
  }

  async arrivedAtDrop(riderId: string, orderId: string) {
    const updated = await this.workflow.run(async (tx) => {
      const locked = await this.lockAssigned(tx, riderId, orderId);
      return this.workflow.setDispatch(tx, {
        orderId,
        to: 'AT_DROP',
        from: ['PICKED'],
        actor: { type: 'rider', id: riderId },
        lockedOrder: locked,
      });
    });
    return this.orderView(riderId, orderId, updated);
  }

  async deliver(riderId: string, orderId: string, otp: string, proof?: DeliveryProofInput) {
    const [order, delivery] = await Promise.all([
      this.assertAssigned(riderId, orderId),
      this.deliveryConfig(),
    ]);
    if (!verifyDeliveryOtp(order.delivery_otp_hash, orderId, otp)) {
      throw AppError.unprocessable(
        'OTP_MISMATCH',
        'Incorrect OTP. Ask the customer for the 4-digit code in their app.',
      );
    }
    const proofPatch = await this.validateProof(
      riderId,
      orderId,
      proof,
      delivery.proofPhotoRequired,
    );
    const updated = await this.workflow.run(async (tx) => {
      const actor = { type: 'rider' as const, id: riderId };
      const transitioned = await this.workflow.transition(tx, {
        orderId,
        to: 'DELIVERED',
        from: ['PICKED_UP'],
        actor,
        patch: {
          ...proofPatch,
          ...(order.payment_method === 'cod' ? { payment_status: 'captured' as const } : {}),
        },
      });
      const done = await this.workflow.setDispatch(tx, {
        orderId,
        to: 'DONE',
        from: ['PICKED', 'AT_DROP'],
        actor,
        lockedOrder: transitioned,
      });
      await tx
        .updateTable('riders')
        .set({ current_order_id: null })
        .where('id', '=', riderId)
        .where('current_order_id', '=', orderId)
        .execute();
      return done;
    });
    return this.orderView(riderId, orderId, updated);
  }

  async undeliverable(
    riderId: string,
    orderId: string,
    reason: string,
    proof?: DeliveryProofInput,
  ) {
    const [order, arrived, delivery] = await Promise.all([
      this.assertAssigned(riderId, orderId),
      this.db
        .selectFrom('order_events')
        .select('created_at')
        .where('order_id', '=', orderId)
        .where('event', '=', 'DISPATCH_AT_DROP')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
      this.deliveryConfig(),
    ]);
    if (order.dispatch_status !== 'AT_DROP')
      throw AppError.conflict(
        'NOT_AT_DROP',
        'Mark yourself arrived at the customer location first',
      );
    if (arrived && Date.now() - arrived.created_at.getTime() < DOORSTEP_WAIT_MS) {
      const minutes = Math.ceil(
        (DOORSTEP_WAIT_MS - (Date.now() - arrived.created_at.getTime())) / 60_000,
      );
      throw AppError.conflict(
        'WAIT_AT_DOORSTEP',
        `Please wait ${minutes} more minute(s) and try calling the customer`,
      );
    }
    // a photo of the door is the rider's evidence that they actually reached the customer
    const proofPatch = await this.validateProof(
      riderId,
      orderId,
      proof,
      delivery.proofPhotoRequired,
    );
    const updated = await this.workflow.run(async (tx) => {
      const actor = { type: 'rider' as const, id: riderId };
      const transitioned = await this.workflow.transition(tx, {
        orderId,
        to: 'UNDELIVERED',
        from: ['PICKED_UP'],
        actor,
        patch: { ...proofPatch, cancel_reason: reason, cancelled_by: 'rider' },
      });
      const done = await this.workflow.setDispatch(tx, {
        orderId,
        to: 'DONE',
        actor,
        lockedOrder: transitioned,
      });
      await tx
        .updateTable('riders')
        .set({ current_order_id: null })
        .where('id', '=', riderId)
        .where('current_order_id', '=', orderId)
        .execute();
      return done;
    });
    return this.orderView(riderId, orderId, updated);
  }

  deliveryConfig() {
    return this.config.get('delivery', { proofPhotoRequired: true });
  }

  /**
   * Doorstep photo (anti "food not delivered" fraud). The app uploads to Storage under the
   * rider's own folder (enforced by storage RLS); we check the path belongs to this trip and exists.
   */
  private async validateProof(
    riderId: string,
    orderId: string,
    proof: DeliveryProofInput | undefined,
    required: boolean,
  ) {
    if (!proof) {
      if (required)
        throw AppError.unprocessable(
          'PROOF_REQUIRED',
          'Take a photo of the package at the door to continue',
        );
      return {};
    }
    const expectedPrefix = `${riderId}/${orderId}/`;
    if (
      !proof.path.startsWith(expectedPrefix) ||
      !/^[\w-]+\.(jpe?g|png|webp)$/i.test(proof.path.slice(expectedPrefix.length))
    ) {
      throw AppError.badRequest('INVALID_PROOF', 'Delivery photo is not attached to this order');
    }
    if (!(await this.storage.exists('delivery-proofs', proof.path))) {
      throw AppError.unprocessable(
        'PROOF_NOT_UPLOADED',
        'The delivery photo has not finished uploading, please retry',
      );
    }
    return {
      delivery_proof_path: proof.path,
      delivery_proof_lat: proof.lat ?? null,
      delivery_proof_lng: proof.lng ?? null,
    };
  }

  async sos(riderId: string, input: SosDto) {
    const rider = await this.db
      .selectFrom('riders')
      .select('city_id')
      .where('id', '=', riderId)
      .executeTakeFirst();
    await this.audit.record(this.db, {
      actorId: riderId,
      action: 'rider.sos',
      entityType: 'rider',
      entityId: riderId,
      after: input,
    });
    if (rider?.city_id) {
      await this.realtime.publish({
        topic: topics.adminOps(rider.city_id),
        event: 'rider_sos',
        payload: { riderId, ...input, at: new Date().toISOString() },
      });
    }
  }

  private async verifyKycDocuments(userId: string, paths: Array<string | undefined>) {
    const unique = [...new Set(paths.filter((p): p is string => Boolean(p)))];
    const prefix = `${userId}/`;
    for (const path of unique) {
      if (!path.startsWith(prefix) || path.includes('..')) {
        throw AppError.badRequest(
          'INVALID_KYC_DOCUMENT',
          'KYC document must be uploaded under your own account',
        );
      }
      if (!(await this.storage.exists('kyc-documents', path))) {
        throw AppError.badRequest('KYC_DOC_NOT_FOUND', 'Uploaded KYC document was not found in storage');
      }
    }
  }

  private async assertAssigned(riderId: string, orderId: string) {
    const order = await this.db
      .selectFrom('orders')
      .selectAll()
      .where('id', '=', orderId)
      .executeTakeFirst();
    if (!order || order.rider_id !== riderId) throw AppError.notFound('Order');
    return order;
  }

  private async lockAssigned(tx: Tx, riderId: string, orderId: string): Promise<Order> {
    const order = await this.workflow.lock(tx, orderId);
    if (order.rider_id !== riderId) throw AppError.notFound('Order');
    return order;
  }

  private toRiderOrderDto(
    order: Pick<
      Order,
      | 'id'
      | 'short_code'
      | 'status'
      | 'dispatch_status'
      | 'delivery_address'
      | 'payment_method'
      | 'total_paise'
      | 'tip_paise'
      | 'customer_note'
      | 'ready_at'
      | 'estimated_delivery_at'
      | 'created_at'
      | 'delivered_at'
    >,
    restaurant: {
      id: string;
      name: string;
      phone: string | null;
      address_line: string;
      lat: number;
      lng: number;
    },
    items: { name: string; variant_name: string | null; quantity: number }[],
    offerPayoutPaise: number,
    proofPhotoRequired: boolean,
  ): RiderOrderDto {
    const active = ACTIVE_ORDER_STATUSES.includes(order.status);
    return {
      id: order.id,
      shortCode: order.short_code,
      status: order.status,
      dispatchStatus: order.dispatch_status,
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        phone: active ? restaurant.phone : null,
        addressLine: restaurant.address_line,
        lat: restaurant.lat,
        lng: restaurant.lng,
      },
      customer: { name: order.delivery_address.contactName },
      dropAddress: order.delivery_address,
      items: items.map((i) => ({
        name: i.name,
        variantName: i.variant_name,
        quantity: i.quantity,
      })),
      paymentMethod: order.payment_method,
      collectPaise: order.payment_method === 'cod' ? order.total_paise : 0,
      payoutPaise: offerPayoutPaise + order.tip_paise,
      customerNote: order.customer_note,
      proofPhotoRequired,
      readyAt: iso(order.ready_at),
      estimatedDeliveryAt: iso(order.estimated_delivery_at),
      createdAt: order.created_at.toISOString(),
      deliveredAt: iso(order.delivered_at),
    };
  }

  async orderView(
    riderId: string,
    orderId: string,
    prefetchedOrder?: Order,
  ): Promise<RiderOrderDto> {
    if (prefetchedOrder && prefetchedOrder.rider_id !== riderId) throw AppError.notFound('Order');

    const [order, restaurant, items, offer, delivery] = await Promise.all([
      prefetchedOrder
        ? Promise.resolve(prefetchedOrder)
        : this.db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst(),
      prefetchedOrder
        ? this.db
            .selectFrom('restaurants')
            .select(['id', 'name', 'phone', 'address_line', 'lat', 'lng'])
            .where('id', '=', prefetchedOrder.restaurant_id)
            .executeTakeFirst()
        : this.db
            .selectFrom('orders as o')
            .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
            .select(['r.id', 'r.name', 'r.phone', 'r.address_line', 'r.lat', 'r.lng'])
            .where('o.id', '=', orderId)
            .executeTakeFirst(),
      this.db
        .selectFrom('order_items')
        .select(['name', 'variant_name', 'quantity'])
        .where('order_id', '=', orderId)
        .execute(),
      this.db
        .selectFrom('rider_offers')
        .select('payout_paise')
        .where('order_id', '=', orderId)
        .where('rider_id', '=', riderId)
        .where('status', '=', 'accepted')
        .executeTakeFirst(),
      this.deliveryConfig(),
    ]);

    if (!order || order.rider_id !== riderId || !restaurant) throw AppError.notFound('Order');
    return this.toRiderOrderDto(
      order,
      restaurant,
      items,
      offer?.payout_paise ?? 0,
      delivery.proofPhotoRequired,
    );
  }
}
