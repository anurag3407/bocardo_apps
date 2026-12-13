import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { haversineMeters } from '../../common/utils/geo';
import { DB, type Db } from '../../infra/database/database';
import type { Order } from '../../infra/database/db.types';
import { GEO_PROVIDER, type GeoProvider, type RouteEstimate } from '../../infra/geo/geo-provider';
import { estimate } from '../../infra/geo/haversine-geo-provider';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { topics } from '../../infra/realtime/realtime-publisher';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { OrderWorkflow, SYSTEM, type Actor } from '../orders/order-workflow.service';
import { LOCATION_FRESH_MS, trackingKeys, type LiveLocation } from '../tracking/tracking.keys';
import { DispatchConfigService } from './dispatch-config.service';
import { rankCandidates, riderPayoutPaise, type DispatchCandidate } from './domain/scoring';
import { RiderPool } from './rider-pool.service';

const DISPATCHABLE = ['ACCEPTED', 'READY'] as const;
/** Wide enough that busy or stale riders nearby cannot crowd out the idle ones. */
const GEO_SEARCH_LIMIT = 500;
/** Riders whose live position we load (one batched Redis read for all of them). */
const LOCATED_POOL = 15;
/** Riders priced with a paid road ETA. */
const ROAD_ETA_CANDIDATES = 5;
const MOVING_SPEED_MPS = 2;
/** A pickup leg beyond this is stale cross-city membership, not a real trip. */
const MAX_PICKUP_DISTANCE_M = 20_000;

const attemptsKey = (orderId: string) => `dispatch:attempts:${orderId}`;
const startLockKey = (orderId: string) => `lock:dispatch:${orderId}`;
const assignLockKey = (orderId: string) => `lock:assign:${orderId}`;
const retryPendingKey = (orderId: string) => `dispatch:retry-pending:${orderId}`;
const failedCooldownKey = (orderId: string) => `dispatch:failed-cooldown:${orderId}`;
const waitingCityKey = (cityId: string) => `dispatch:waiting:${cityId}`;
const FAILED_RETRY_COOLDOWN_S = 180;

export type DispatchTrigger = 'start' | 'retry' | 'watchdog' | 'wake';

/**
 * Sequential-offer dispatch: one rider at a time gets a short-lived offer; on reject or
 * timeout the next best rider is tried with a wider radius and a higher payout.
 */
@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV_STORE) private readonly kv: KvStore,
    @Inject(GEO_PROVIDER) private readonly geo: GeoProvider,
    private readonly workflow: OrderWorkflow,
    private readonly outbox: OutboxService,
    private readonly pool: RiderPool,
    private readonly config: DispatchConfigService,
  ) {}

  async start(orderId: string, trigger: DispatchTrigger = 'start'): Promise<void> {
    // One dispatcher per order at a time, across all API instances. A cache
    // outage must not stop dispatch entirely; the offer transaction below
    // re-checks under a Postgres advisory lock either way.
    let acquired = true;
    try {
      acquired = await this.kv.set(startLockKey(orderId), 1, { ttlSeconds: 15, onlyIfAbsent: true });
    } catch (err) {
      this.logger.warn(`dispatch lock unavailable for ${orderId}: ${(err as Error).message}`);
    }
    if (!acquired) return;
    try {
      await this.dispatchOnce(orderId, trigger);
    } finally {
      await this.kv.del(startLockKey(orderId)).catch(() => undefined);
    }
  }

  private async dispatchOnce(orderId: string, trigger: DispatchTrigger) {
    const [order, liveOffer] = await Promise.all([
      this.db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst(),
      this.db
        .selectFrom('rider_offers')
        .select('id')
        .where('order_id', '=', orderId)
        .where('status', '=', 'pending')
        .where('expires_at', '>', new Date())
        .executeTakeFirst(),
    ]);
    if (!order || order.rider_id || !DISPATCHABLE.includes(order.status as never) || liveOffer) {
      if (order?.rider_id || (order && !DISPATCHABLE.includes(order.status as never))) {
        await this.kv.del(retryPendingKey(orderId), failedCooldownKey(orderId)).catch(() => undefined);
      }
      return;
    }
    if (!['UNASSIGNED', 'SEARCHING', 'FAILED'].includes(order.dispatch_status)) return;

    // A delayed dispatch.start (from ACCEPTED / extendPrep) must not bypass an active retry loop.
    if (trigger === 'start' && order.dispatch_status !== 'UNASSIGNED') return;
    if (trigger === 'watchdog' && order.dispatch_status === 'SEARCHING') {
      const pending = await this.kv.get(retryPendingKey(orderId)).catch(() => null);
      if (pending) return;
    }
    if (trigger === 'watchdog' && order.dispatch_status === 'FAILED') {
      const cooling = await this.kv.get(failedCooldownKey(orderId)).catch(() => null);
      if (cooling) return;
    }
    if (trigger === 'retry' || trigger === 'wake') {
      await this.kv.del(retryPendingKey(orderId), failedCooldownKey(orderId)).catch(() => undefined);
    }

    const cfg = await this.config.get();
    if (order.dispatch_status === 'FAILED') {
      // Check candidate availability silently before flipping FAILED -> SEARCHING so
      // an empty rider pool never loops FAILED -> SEARCHING -> FAILED or spams pushes.
      const maxRadius = cfg.radiiMeters[cfg.radiiMeters.length - 1];
      const candidates = await this.findCandidates(order, maxRadius);
      if (!candidates.length) {
        await Promise.all([
          this.kv
            .set(failedCooldownKey(orderId), 1, { ttlSeconds: FAILED_RETRY_COOLDOWN_S })
            .catch(() => undefined),
          this.kv.set(waitingCityKey(order.city_id), 1, { ttlSeconds: 3600 }).catch(() => undefined),
        ]);
        return;
      }
      await this.offerBest(order, candidates, cfg.maxAttempts, cfg.offerTimeoutSeconds);
      return;
    }

    const attempt = await this.kv.incr(attemptsKey(orderId), 6 * 60 * 60);
    const radius = cfg.radiiMeters[Math.min(attempt - 1, cfg.radiiMeters.length - 1)];

    const candidates = await this.findCandidates(order, radius);
    if (!candidates.length) {
      if (attempt >= cfg.maxAttempts) {
        this.logger.warn(`dispatch failed for ${order.short_code} after ${attempt} attempts`);
        await this.workflow.run(async (tx) => {
          const searching =
            order.dispatch_status === 'UNASSIGNED'
              ? await this.workflow.setDispatch(tx, {
                  orderId,
                  to: 'SEARCHING',
                  actor: SYSTEM,
                  metadata: { attempt },
                })
              : undefined;
          await this.workflow.setDispatch(tx, {
            orderId,
            to: 'FAILED',
            from: ['SEARCHING'],
            actor: SYSTEM,
            lockedOrder: searching,
            metadata: { attempt },
          });
        });
        await Promise.all([
          this.kv
            .set(failedCooldownKey(orderId), 1, { ttlSeconds: FAILED_RETRY_COOLDOWN_S })
            .catch(() => undefined),
          this.kv.set(waitingCityKey(order.city_id), 1, { ttlSeconds: 3600 }).catch(() => undefined),
          this.kv.del(retryPendingKey(orderId)).catch(() => undefined),
        ]);
        return;
      }
      await Promise.all([
        this.kv
          .set(retryPendingKey(orderId), 1, { ttlSeconds: cfg.retryDelaySeconds + 30 })
          .catch(() => undefined),
        this.kv.set(waitingCityKey(order.city_id), 1, { ttlSeconds: 3600 }).catch(() => undefined),
      ]);
      await this.workflow.run(async (tx) => {
        if (order.dispatch_status === 'UNASSIGNED') {
          await this.workflow.setDispatch(tx, {
            orderId,
            to: 'SEARCHING',
            actor: SYSTEM,
            metadata: { attempt },
          });
        } else {
          // Bump updated_at alongside scheduling retry so watchdog falls back cleanly if Redis loses state.
          await tx
            .updateTable('orders')
            .set({ updated_at: new Date() })
            .where('id', '=', orderId)
            .execute();
        }
        await this.outbox.enqueue(tx, 'job.schedule', {
          name: 'dispatch.retry',
          payload: { orderId },
          delaySeconds: cfg.retryDelaySeconds,
          dedupeId: `dispatch-retry-${orderId}-${attempt}`,
        });
      });
      return;
    }

    await this.offerBest(order, candidates, attempt, cfg.offerTimeoutSeconds);
  }

  private async offerBest(
    order: Order,
    candidates: DispatchCandidate[],
    attempt: number,
    offerTimeoutSeconds: number,
  ) {
    const orderId = order.id;
    const [best] = rankCandidates(candidates);
    // Never price a pickup leg from a stale cross-city position.
    const pickupDistanceM = Math.min(best.distanceToRestaurantM, MAX_PICKUP_DISTANCE_M);
    const payoutPaise = riderPayoutPaise(order.distance_m + pickupDistanceM, attempt);
    const expiresAt = new Date(Date.now() + offerTimeoutSeconds * 1000);
    const restaurant = await this.db
      .selectFrom('restaurants')
      .select(['name', 'address_line'])
      .where('id', '=', order.restaurant_id)
      .executeTakeFirstOrThrow();

    await this.workflow.run(async (tx) => {
      // The Redis start lock can expire while ETAs are computed; make offer
      // creation itself single-flight per order.
      await sql`select pg_advisory_xact_lock(hashtext(${`dispatch:${orderId}`}))`.execute(tx);
      const live = await tx
        .selectFrom('rider_offers')
        .select('id')
        .where('order_id', '=', orderId)
        .where('status', '=', 'pending')
        .where('expires_at', '>', new Date())
        .executeTakeFirst();
      if (live) return;
      const fresh = await this.workflow.lock(tx, orderId);
      if (
        fresh.rider_id ||
        !DISPATCHABLE.includes(fresh.status as never) ||
        !['UNASSIGNED', 'SEARCHING', 'FAILED'].includes(fresh.dispatch_status)
      )
        return;

      if (fresh.dispatch_status !== 'SEARCHING') {
        await this.workflow.setDispatch(tx, {
          orderId,
          to: 'SEARCHING',
          actor: SYSTEM,
          lockedOrder: fresh,
          metadata: { attempt },
        });
      }

      const offer = await tx
        .insertInto('rider_offers')
        .values({
          order_id: orderId,
          rider_id: best.riderId,
          score: best.score,
          distance_m: pickupDistanceM,
          payout_paise: payoutPaise,
          expires_at: expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .updateTable('riders')
        .set({ offers_received: sql`offers_received + 1` })
        .where('id', '=', best.riderId)
        .execute();
      await this.workflow.recordEvent(tx, orderId, 'RIDER_OFFERED', SYSTEM, {
        riderId: best.riderId,
        offerId: offer.id,
        attempt,
        score: best.score,
      });

      const payload = {
        offerId: offer.id,
        orderId,
        shortCode: order.short_code,
        restaurantName: restaurant.name,
        restaurantAddress: restaurant.address_line,
        pickup: { lat: order.pickup_lat, lng: order.pickup_lng },
        drop: { lat: order.drop_lat, lng: order.drop_lng },
        pickupDistanceM: best.distanceToRestaurantM,
        tripDistanceM: order.distance_m,
        payoutPaise,
        isCod: order.payment_method === 'cod',
        collectPaise: order.payment_method === 'cod' ? order.total_paise : 0,
        expiresAt: expiresAt.toISOString(),
      };
      await this.outbox.enqueueBatch(tx, [
        {
          topic: 'realtime.publish',
          payload: {
            messages: [{ topic: topics.rider(best.riderId), event: 'offer', payload }],
          },
        },
        {
          topic: 'push.user',
          payload: {
            userId: best.riderId,
            app: 'rider',
            message: {
              title: `New delivery · ₹${Math.round(payoutPaise / 100)}`,
              body: `Pickup from ${restaurant.name} · ${(best.distanceToRestaurantM / 1000).toFixed(1)} km away`,
              channel: 'offers',
              data: { type: 'offer', offerId: offer.id, orderId },
            },
          },
        },
        {
          topic: 'job.schedule',
          payload: {
            name: 'dispatch.offer-timeout',
            payload: { offerId: offer.id },
            delaySeconds: offerTimeoutSeconds + 2,
            dedupeId: `offer-timeout-${offer.id}`,
          },
        },
      ]);
    });
  }

  async acceptOffer(riderId: string, offerId: string): Promise<Order> {
    const offer = await this.db
      .selectFrom('rider_offers')
      .selectAll()
      .where('id', '=', offerId)
      .where('rider_id', '=', riderId)
      .executeTakeFirst();
    if (!offer) throw AppError.notFound('Offer');
    let acquired = true;
    try {
      acquired = await this.kv.set(assignLockKey(offer.order_id), riderId, {
        ttlSeconds: 10,
        onlyIfAbsent: true,
      });
    } catch (err) {
      // DB row locks still prevent a double assignment.
      this.logger.warn(`assign lock unavailable for ${offer.order_id}: ${(err as Error).message}`);
    }
    if (!acquired) {
      throw AppError.conflict('OFFER_TAKEN', 'This order is being assigned to someone else');
    }
    try {
      const order = await this.workflow.run(async (tx) => {
        const current = await tx
          .selectFrom('rider_offers')
          .selectAll()
          .where('id', '=', offerId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (current.status !== 'pending' || current.expires_at < new Date()) {
          if (current.status === 'pending')
            await tx
              .updateTable('rider_offers')
              .set({ status: 'expired' })
              .where('id', '=', offerId)
              .execute();
          throw AppError.conflict('OFFER_EXPIRED', 'This offer has expired');
        }
        const locked = await this.workflow.lock(tx, current.order_id);
        if (locked.rider_id || !DISPATCHABLE.includes(locked.status as never)) {
          await tx
            .updateTable('rider_offers')
            .set({ status: 'cancelled', responded_at: new Date() })
            .where('id', '=', offerId)
            .execute();
          throw AppError.conflict('ORDER_UNAVAILABLE', 'This order is no longer available');
        }
        const rider = await tx
          .selectFrom('riders')
          .selectAll()
          .where('id', '=', riderId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (rider.current_order_id)
          throw AppError.conflict('RIDER_BUSY', 'Finish your current delivery first');
        if (!rider.is_online)
          throw AppError.conflict('RIDER_OFFLINE', 'Go online to accept orders');
        // The offer filter used a possibly-stale cash figure; re-check under lock.
        if (
          locked.payment_method === 'cod' &&
          rider.cash_in_hand_paise + locked.total_paise > rider.cash_limit_paise
        )
          throw AppError.unprocessable(
            'COD_EXPOSURE_LIMIT',
            'Deposit your COD cash before taking more cash orders',
          );

        await tx
          .updateTable('rider_offers')
          .set({ status: 'accepted', responded_at: new Date() })
          .where('id', '=', offerId)
          .execute();
        await tx
          .updateTable('riders')
          .set({ current_order_id: locked.id, offers_accepted: sql`offers_accepted + 1` })
          .where('id', '=', riderId)
          .execute();
        return this.workflow.setDispatch(tx, {
          orderId: locked.id,
          to: 'ASSIGNED',
          from: ['SEARCHING', 'UNASSIGNED', 'FAILED'],
          actor: { type: 'rider', id: riderId },
          patch: { rider_id: riderId },
          metadata: { offerId },
          lockedOrder: locked,
        });
      });
      await Promise.all([
        this.pool.markBusy(riderId, order.city_id),
        this.kv
          .del(attemptsKey(order.id), retryPendingKey(order.id), failedCooldownKey(order.id))
          .catch(() => undefined),
      ]);
      return order;
    } catch (err) {
      // The transaction rolled back the offer status write; persist it outside
      // so the rider does not keep staring at a dead offer.
      if (err instanceof AppError && (err.code === 'OFFER_EXPIRED' || err.code === 'ORDER_UNAVAILABLE')) {
        await this.db
          .updateTable('rider_offers')
          .set({
            status: err.code === 'OFFER_EXPIRED' ? 'expired' : 'cancelled',
            responded_at: new Date(),
          })
          .where('id', '=', offerId)
          .where('status', '=', 'pending')
          .execute()
          .catch(() => undefined);
      }
      throw err;
    } finally {
      await this.kv.del(assignLockKey(offer.order_id)).catch(() => undefined);
    }
  }

  async rejectOffer(riderId: string, offerId: string, reason?: string) {
    const updated = await this.db
      .updateTable('rider_offers')
      .set({ status: 'rejected', responded_at: new Date() })
      .where('id', '=', offerId)
      .where('rider_id', '=', riderId)
      .where('status', '=', 'pending')
      .returning('order_id')
      .executeTakeFirst();
    if (!updated) throw AppError.conflict('OFFER_EXPIRED', 'This offer is no longer active');
    this.logger.debug(`offer ${offerId} rejected: ${reason ?? 'no reason'}`);
    await this.start(updated.order_id, 'retry');
  }

  async expireOffer(offerId: string) {
    const updated = await this.db
      .updateTable('rider_offers')
      .set({ status: 'expired' })
      .where('id', '=', offerId)
      .where('status', '=', 'pending')
      .returning('order_id')
      .executeTakeFirst();
    if (updated) await this.start(updated.order_id, 'retry');
  }

  /** Takes the order away from its rider (offline, stuck, or by ops) and searches again. */
  async reassign(orderId: string, actor: Actor, reason: string) {
    const previous = await this.workflow.run(async (tx) => {
      const order = await this.workflow.lock(tx, orderId);
      if (['PICKED', 'AT_DROP', 'DONE'].includes(order.dispatch_status)) {
        throw AppError.conflict('CANNOT_REASSIGN', 'The food has already been picked up');
      }
      if (!order.rider_id) return null;
      await tx
        .updateTable('riders')
        .set({ current_order_id: null })
        .where('id', '=', order.rider_id)
        .where('current_order_id', '=', orderId)
        .execute();
      await tx
        .updateTable('rider_offers')
        .set({ status: 'cancelled' })
        .where('order_id', '=', orderId)
        .where('status', '=', 'accepted')
        .execute();
      await this.workflow.setDispatch(tx, {
        orderId,
        to: 'SEARCHING',
        actor,
        patch: { rider_id: null },
        metadata: { reason, previousRiderId: order.rider_id },
      });
      await this.outbox.enqueue(tx, 'push.user', {
        userId: order.rider_id,
        app: 'rider',
        message: {
          title: 'Order reassigned',
          body: `Order #${order.short_code} was moved to another partner`,
          data: { type: 'reassigned', orderId },
        },
      });
      return { riderId: order.rider_id, cityId: order.city_id };
    });
    if (previous) await this.releaseRider(previous.riderId, previous.cityId);
    await this.kv
      .del(attemptsKey(orderId), retryPendingKey(orderId), failedCooldownKey(orderId))
      .catch(() => undefined);
    await this.start(orderId, 'retry');
  }

  /** Order finished or cancelled: close offers and free the rider. Idempotent. */
  async onOrderClosed(orderId: string) {
    const order = await this.db
      .selectFrom('orders')
      .select(['id', 'rider_id', 'city_id'])
      .where('id', '=', orderId)
      .executeTakeFirst();
    if (!order) return;
    await this.db
      .updateTable('rider_offers')
      .set({ status: 'cancelled' })
      .where('order_id', '=', orderId)
      .where('status', '=', 'pending')
      .execute();
    await this.kv
      .del(attemptsKey(orderId), retryPendingKey(orderId), failedCooldownKey(orderId))
      .catch(() => undefined);
    if (!order.rider_id) return;
    await this.db
      .updateTable('riders')
      .set({ current_order_id: null })
      .where('id', '=', order.rider_id)
      .where('current_order_id', '=', orderId)
      .execute();
    await this.releaseRider(order.rider_id, order.city_id);
  }

  /** Re-runs dispatch for waiting orders in a city once a rider comes online or frees up. */
  async wakeCity(cityId: string): Promise<void> {
    const hasWaiting = await this.kv.get(waitingCityKey(cityId)).catch(() => '1');
    if (!hasWaiting) return;
    const waiting = await this.db
      .selectFrom('orders as o')
      .select('o.id')
      .where('o.city_id', '=', cityId)
      .where('o.rider_id', 'is', null)
      .where('o.status', 'in', ['ACCEPTED', 'READY'])
      .where('o.dispatch_status', 'in', ['SEARCHING', 'FAILED'])
      .orderBy('o.created_at', 'asc')
      .limit(5)
      .execute();
    if (!waiting.length) {
      await this.kv.del(waitingCityKey(cityId)).catch(() => undefined);
      return;
    }
    for (const { id } of waiting) {
      await this.start(id, 'wake').catch((e) =>
        this.logger.warn(`wake ${id} failed: ${(e as Error).message}`),
      );
    }
  }

  private async releaseRider(riderId: string, cityId: string) {
    const rider = await this.db
      .selectFrom('riders')
      .select(['is_online', 'current_order_id'])
      .where('id', '=', riderId)
      .executeTakeFirst();
    if (rider?.is_online && !rider.current_order_id) {
      await this.pool.markIdle(riderId, cityId);
      await this.wakeCity(cityId).catch(() => undefined);
    }
  }

  private async findCandidates(order: Order, radiusM: number): Promise<DispatchCandidate[]> {
    const pickup = { lat: order.pickup_lat, lng: order.pickup_lng };

    let nearbyIds: string[] | null = null;
    try {
      const [hits, idle] = await Promise.all([
        this.kv.geoSearch(
          trackingKeys.ridersGeo(order.city_id),
          pickup.lng,
          pickup.lat,
          radiusM,
          GEO_SEARCH_LIMIT,
        ),
        this.kv.smembers(trackingKeys.idleRiders(order.city_id)),
      ]);
      const idleSet = new Set(idle);
      nearbyIds = hits.map((h) => h.member).filter((id) => idleSet.has(id));
      if (!nearbyIds.length) return [];
    } catch (err) {
      this.logger.warn(`geo index unavailable, using database fallback: ${(err as Error).message}`);
    }

    let baseQ = this.db
      .selectFrom('riders as r')
      .innerJoin('profiles as p', 'p.id', 'r.id')
      .select([
        'r.id',
        'r.rating_avg',
        'r.rating_count',
        'r.offers_received',
        'r.offers_accepted',
        'r.last_lat',
        'r.last_lng',
        'r.last_seen_at',
      ])
      .where('r.city_id', '=', order.city_id)
      .where('r.is_online', '=', true)
      .where('r.kyc_status', '=', 'approved')
      .where('r.current_order_id', 'is', null)
      .where('p.is_blocked', '=', false);
    if (order.payment_method === 'cod')
      baseQ = baseQ.where(sql<boolean>`cash_in_hand_paise + ${order.total_paise} <= cash_limit_paise`);

    const [offeredRows, candidateRows] = await Promise.all([
      this.db
        .selectFrom('rider_offers')
        .select('rider_id')
        .where('order_id', '=', order.id)
        .execute(),
      nearbyIds !== null
        ? baseQ.where('r.id', 'in', nearbyIds).execute()
        : baseQ.where('r.last_seen_at', '>', new Date(Date.now() - LOCATION_FRESH_MS)).execute(),
    ]);
    const offered = new Set(offeredRows.map((r) => r.rider_id));
    let riders: typeof candidateRows;
    if (nearbyIds !== null) {
      const ids = nearbyIds.filter((id) => !offered.has(id));
      if (!ids.length) return [];
      const nearestFirst = new Map(ids.map((id, i) => [id, i]));
      riders = candidateRows
        .filter((r) => !offered.has(r.id))
        .sort((a, b) => nearestFirst.get(a.id)! - nearestFirst.get(b.id)!)
        .slice(0, LOCATED_POOL);
    } else {
      // Redis outage: fall back to last persisted positions in Postgres
      riders = candidateRows
        .flatMap((r) =>
          r.last_lat !== null && r.last_lng !== null && !offered.has(r.id)
            ? [{ rider: r, distanceM: haversineMeters(pickup, { lat: r.last_lat, lng: r.last_lng }) }]
            : [],
        )
        .filter((r) => r.distanceM <= radiusM)
        .sort((a, b) => a.distanceM - b.distanceM)
        .slice(0, LOCATED_POOL)
        .map((r) => r.rider);
    }
    if (!riders.length) return [];

    // one Redis command for every candidate's position and idle time; Redis down → DB fallback
    const snapshots = await this.pool
      .snapshots(riders.map((r) => r.id))
      .catch(() => riders.map(() => ({ location: null, idleSeconds: 0 })));
    const located = riders
      .map((r, i) => {
        const live = snapshots[i].location;
        const position: LiveLocation | null =
          live ??
          (r.last_lat !== null && r.last_lng !== null && r.last_seen_at
            ? {
                lat: r.last_lat,
                lng: r.last_lng,
                heading: null,
                speedMps: null,
                at: r.last_seen_at.toISOString(),
              }
            : null);
        if (!position) return null;
        const ageMs = Date.now() - new Date(position.at).getTime();
        // NaN age means a corrupt/legacy record; treat it as stale.
        if (!Number.isFinite(ageMs) || ageMs > LOCATION_FRESH_MS) return null;
        return { rider: r, position, idleSeconds: snapshots[i].idleSeconds };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (!located.length) return [];

    type Located = (typeof located)[number];
    const toCandidate = (l: Located, route: RouteEstimate): DispatchCandidate => ({
      riderId: l.rider.id,
      etaToRestaurantS: route.durationS,
      distanceToRestaurantM: route.distanceM,
      idleSeconds: l.idleSeconds,
      acceptanceRate: l.rider.offers_received
        ? l.rider.offers_accepted / l.rider.offers_received
        : 1,
      ratingAvg: l.rider.rating_avg,
      ratingCount: l.rider.rating_count,
    });

    // Rank everyone on the full score with a free estimate, then pay for road ETAs only on the
    // finalists, so a slightly farther but far more reliable rider still gets considered.
    const byId = new Map(located.map((l) => [l.rider.id, l]));
    const finalists = rankCandidates(
      located.map((l) => toCandidate(l, estimate(l.position, pickup))),
    )
      .slice(0, ROAD_ETA_CANDIDATES)
      .map((c) => byId.get(c.riderId)!);

    const etas = await this.geo.etaToDestination(
      finalists.map((l) => ({
        lat: l.position.lat,
        lng: l.position.lng,
        heading:
          (l.position.speedMps ?? 0) >= MOVING_SPEED_MPS && Number.isFinite(l.position.heading)
            ? ((Math.round(l.position.heading!) % 360) + 360) % 360
            : null,
      })),
      pickup,
    );
    return finalists
      .map((l, i) => toCandidate(l, etas[i] ?? estimate(l.position, pickup)))
      .filter((c) => c.distanceToRestaurantM <= MAX_PICKUP_DISTANCE_M);
  }
}
