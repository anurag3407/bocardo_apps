import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'kysely';
import { AppError } from '../../common/errors/app-error';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import { RealtimePublisher, topics, type RealtimeMessage } from '../../infra/realtime/realtime-publisher';
import { NotificationsService } from '../../platform/notifications/notifications.service';
import { canCall, type CallParty } from './call-policy';
import { iceServersFor, type IceServer } from './ice-servers';

/** How long the callee's phone rings before the call counts as missed. */
export const RING_TIMEOUT_S = 45;
/** Hard cap on one call; the apps hang up at this point. */
export const MAX_CALL_S = 10 * 60;
const MAX_CALLS_PER_10_MIN = 6;
const SDP_TTL_S = 120;
const MAX_SDP_BYTES = 20_000;

type CallState = 'ringing' | 'active' | 'completed' | 'declined' | 'missed' | 'cancelled' | 'failed';
const LIVE: CallState[] = ['ringing', 'active'];

export interface VoipPeer {
  role: CallParty;
  /** What the other side sees: never a phone number. */
  name: string;
}

export interface VoipCallView {
  callId: string;
  orderId: string;
  orderShortCode: string;
  /** Which side of the call the requester is on. */
  direction: 'outgoing' | 'incoming';
  state: CallState;
  peer: VoipPeer;
  iceServers: IceServer[];
  /** The caller's SDP offer; only for the callee while ringing. */
  offer: string | null;
  /** The callee's SDP answer; only for the caller once answered. */
  answer: string | null;
  createdAt: string;
  answeredAt: string | null;
  ringTimeoutS: number;
  maxDurationS: number;
}

interface CallRow {
  id: string;
  order_id: string;
  caller_id: string;
  caller_role: string;
  callee_role: string;
  callee_id: string | null;
  status: string;
  created_at: Date;
  answered_at: Date | null;
}

interface OrderParties {
  id: string;
  short_code: string;
  status: Parameters<typeof canCall>[2]['status'];
  dispatch_status: Parameters<typeof canCall>[2]['dispatchStatus'];
  customer_id: string;
  rider_id: string | null;
  restaurant_id: string;
  restaurant_name: string;
  delivered_at: Date | null;
}

const offerKey = (id: string) => `voip:${id}:offer`;
const answerKey = (id: string) => `voip:${id}:answer`;

/**
 * Masked in-app calling between the parties of an order, with no telephony provider.
 * The API authorises the call and relays the WebRTC offer/answer over each party's private
 * realtime topic; audio flows peer-to-peer or through our own TURN relay. No phone number is
 * ever sent to either app, and every call is logged against the order for disputes.
 */
@Injectable()
export class VoipService {
  private readonly logger = new Logger(VoipService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KV_STORE) private readonly kv: KvStore,
    @Inject(ENV) private readonly env: Env,
    private readonly realtime: RealtimePublisher,
    private readonly notifications: NotificationsService,
  ) {}

  async start(userId: string, orderId: string, callee: CallParty): Promise<VoipCallView> {
    const order = await this.order(orderId);
    const caller = await this.roleOf(userId, order);
    if (!caller) throw AppError.notFound('Order');
    const allowed = canCall(caller, callee, {
      status: order.status,
      dispatchStatus: order.dispatch_status,
      hasRider: !!order.rider_id,
      deliveredAt: order.delivered_at,
    });
    if (!allowed.ok) throw AppError.conflict('CALL_NOT_ALLOWED', allowed.reason);

    const count = await this.kv
      .incr(`calls:${orderId}:${userId}:${Math.floor(Date.now() / 600_000)}`, 600)
      .catch(() => 1);
    if (count > MAX_CALLS_PER_10_MIN)
      throw AppError.tooManyRequests('Too many call attempts, please wait a few minutes');

    // one live call per order pair: a second tap re-opens the ringing call instead of a new one
    const live = await this.db
      .selectFrom('call_logs')
      .selectAll()
      .where('order_id', '=', orderId)
      .where('provider', '=', 'voip')
      .where('status', 'in', LIVE)
      .where('created_at', '>', new Date(Date.now() - MAX_CALL_S * 1000))
      .orderBy('created_at', 'desc')
      .executeTakeFirst();
    if (live) {
      if (live.caller_id === userId && live.callee_role === callee) {
        return this.view(live, userId, order);
      }
      throw AppError.conflict('LINE_BUSY', 'Someone on this order is already on a call');
    }

    const calleeId =
      callee === 'customer' ? order.customer_id : callee === 'rider' ? order.rider_id : null;
    const row = await this.db
      .insertInto('call_logs')
      .values({
        order_id: orderId,
        caller_id: userId,
        caller_role: caller,
        callee_role: callee,
        callee_id: calleeId,
        provider: 'voip',
        status: 'ringing',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const callerName = await this.nameFor(caller, userId, order);
    const incoming = {
      callId: row.id,
      orderId,
      orderShortCode: order.short_code,
      peer: { role: caller, name: callerName },
      createdAt: row.created_at.toISOString(),
    };
    await this.publishToCallee(row, order, 'call.incoming', incoming);
    await this.ringPush(row, order, callerName).catch((err: Error) =>
      this.logger.warn(`call push failed: ${err.message}`),
    );
    return this.view(row, userId, order);
  }

  /** Calls ringing for this user right now (polling fallback when realtime is unavailable). */
  async incoming(userId: string): Promise<VoipCallView[]> {
    const since = new Date(Date.now() - RING_TIMEOUT_S * 1000);
    const rows = await this.db
      .selectFrom('call_logs as c')
      .selectAll('c')
      .where('c.provider', '=', 'voip')
      .where('c.status', '=', 'ringing')
      .where('c.created_at', '>', since)
      .where('c.caller_id', '!=', userId)
      .where((eb) =>
        eb.or([
          eb('c.callee_id', '=', userId),
          eb.and([
            eb('c.callee_role', '=', 'restaurant'),
            eb.exists(
              eb
                .selectFrom('orders as o')
                .innerJoin('restaurant_members as m', 'm.restaurant_id', 'o.restaurant_id')
                .select('o.id')
                .whereRef('o.id', '=', 'c.order_id')
                .where('m.user_id', '=', userId),
            ),
          ]),
        ]),
      )
      .orderBy('c.created_at', 'desc')
      .limit(3)
      .execute();
    return Promise.all(rows.map(async (r) => this.view(r, userId, await this.order(r.order_id))));
  }

  async get(userId: string, callId: string): Promise<VoipCallView> {
    const { row, order } = await this.load(callId, userId);
    return this.view(await this.expireIfStale(row), userId, order);
  }

  /** Caller → callee: the SDP offer (ICE candidates already gathered into it). */
  async offer(userId: string, callId: string, sdp: string) {
    const { row, order } = await this.load(callId, userId);
    if (row.caller_id !== userId) throw AppError.forbidden();
    if (row.status !== 'ringing') throw AppError.conflict('CALL_OVER', 'This call has ended');
    assertSdp(sdp);
    await this.kv.set(offerKey(callId), sdp, { ttlSeconds: SDP_TTL_S });
    await this.publishToCallee(row, order, 'call.offer', { callId, sdp });
  }

  /** Callee picks up. First device to answer wins (several restaurant phones may ring). */
  async answer(userId: string, callId: string, sdp: string): Promise<VoipCallView> {
    const { row, order } = await this.load(callId, userId);
    if (row.caller_id === userId) throw AppError.forbidden();
    assertSdp(sdp);
    const claimed = await this.db
      .updateTable('call_logs')
      .set({ status: 'active', answered_at: new Date(), callee_id: userId })
      .where('id', '=', callId)
      .where('status', '=', 'ringing')
      .returningAll()
      .executeTakeFirst();
    if (!claimed) {
      throw AppError.conflict(
        'CALL_OVER',
        row.status === 'active' ? 'Answered on another device' : 'This call has ended',
      );
    }
    await this.kv.set(answerKey(callId), sdp, { ttlSeconds: SDP_TTL_S });
    await this.realtime.publish(
      { topic: topics.user(row.caller_id), event: 'call.answered', payload: { callId, sdp } },
      ...(row.callee_role === 'restaurant'
        ? [
            {
              topic: topics.restaurant(order.restaurant_id),
              event: 'call.taken',
              payload: { callId, by: userId },
            },
          ]
        : []),
    );
    return this.view(claimed, userId, order);
  }

  async decline(userId: string, callId: string) {
    const { row, order } = await this.load(callId, userId);
    if (row.caller_id === userId) return this.end(userId, callId, 'cancelled');
    await this.finish(row, order, 'declined', userId);
  }

  async end(userId: string, callId: string, reason?: string) {
    const { row, order } = await this.load(callId, userId);
    const state: CallState =
      row.status === 'active'
        ? 'completed'
        : reason === 'timeout'
          ? 'missed'
          : row.caller_id === userId
            ? 'cancelled'
            : 'declined';
    await this.finish(row, order, reason === 'failed' ? 'failed' : state, userId);
  }

  /** Calls whose apps died mid-call or mid-ring: close them so logs and "line busy" stay right. */
  @Interval(60_000)
  async sweep() {
    const now = Date.now();
    await this.db
      .updateTable('call_logs')
      .set({ status: 'missed', ended_at: new Date(), end_reason: 'timeout' })
      .where('provider', '=', 'voip')
      .where('status', '=', 'ringing')
      .where('created_at', '<', new Date(now - (RING_TIMEOUT_S + 30) * 1000))
      .execute();
    await this.db
      .updateTable('call_logs')
      .set({
        status: 'completed',
        ended_at: new Date(),
        end_reason: 'max_duration',
        duration_seconds: sql<number>`least(${MAX_CALL_S}, extract(epoch from (now() - answered_at))::int)`,
      })
      .where('provider', '=', 'voip')
      .where('status', '=', 'active')
      .where('answered_at', '<', new Date(now - (MAX_CALL_S + 60) * 1000))
      .execute();
  }

  // ── internals ──────────────────────────────────────────────────────────

  private async finish(row: CallRow, order: OrderParties, state: CallState, by: string) {
    if (!LIVE.includes(row.status as CallState)) return;
    const ended = new Date();
    const res = await this.db
      .updateTable('call_logs')
      .set({
        status: state,
        ended_at: ended,
        end_reason: state,
        duration_seconds: row.answered_at
          ? Math.max(0, Math.round((ended.getTime() - row.answered_at.getTime()) / 1000))
          : 0,
      })
      .where('id', '=', row.id)
      .where('status', 'in', LIVE)
      .executeTakeFirst();
    if (Number(res.numUpdatedRows) === 0) return;
    await this.kv.del(offerKey(row.id), answerKey(row.id)).catch(() => undefined);

    const payload = { callId: row.id, reason: state, by };
    const messages: RealtimeMessage[] = [
      { topic: topics.user(row.caller_id), event: 'call.ended', payload },
    ];
    if (row.callee_id) messages.push({ topic: topics.user(row.callee_id), event: 'call.ended', payload });
    if (row.callee_role === 'restaurant')
      messages.push({ topic: topics.restaurant(order.restaurant_id), event: 'call.ended', payload });
    await this.realtime.publish(...messages).catch(() => undefined);
  }

  private async expireIfStale(row: CallRow): Promise<CallRow> {
    if (row.status !== 'ringing') return row;
    if (Date.now() - row.created_at.getTime() < RING_TIMEOUT_S * 1000) return row;
    await this.db
      .updateTable('call_logs')
      .set({ status: 'missed', ended_at: new Date(), end_reason: 'timeout' })
      .where('id', '=', row.id)
      .where('status', '=', 'ringing')
      .execute();
    return { ...row, status: 'missed' };
  }

  private async view(row: CallRow, userId: string, order: OrderParties): Promise<VoipCallView> {
    const outgoing = row.caller_id === userId;
    const peerRole = (outgoing ? row.callee_role : row.caller_role) as CallParty;
    const peerId = outgoing ? row.callee_id : row.caller_id;
    const [name, offer, answer] = await Promise.all([
      this.nameFor(peerRole, peerId, order),
      !outgoing && row.status === 'ringing'
        ? this.kv.get<string>(offerKey(row.id)).catch(() => null)
        : Promise.resolve(null),
      outgoing && row.status === 'active'
        ? this.kv.get<string>(answerKey(row.id)).catch(() => null)
        : Promise.resolve(null),
    ]);
    return {
      callId: row.id,
      orderId: row.order_id,
      orderShortCode: order.short_code,
      direction: outgoing ? 'outgoing' : 'incoming',
      state: row.status as CallState,
      peer: { role: peerRole, name },
      iceServers: iceServersFor(this.env, userId),
      offer,
      answer,
      createdAt: row.created_at.toISOString(),
      answeredAt: row.answered_at?.toISOString() ?? null,
      ringTimeoutS: RING_TIMEOUT_S,
      maxDurationS: MAX_CALL_S,
    };
  }

  private async load(callId: string, userId: string) {
    const row = await this.db
      .selectFrom('call_logs')
      .selectAll()
      .where('id', '=', callId)
      .where('provider', '=', 'voip')
      .executeTakeFirst();
    if (!row) throw AppError.notFound('Call');
    const order = await this.order(row.order_id);
    const isCaller = row.caller_id === userId;
    const isCallee =
      row.callee_id === userId ||
      (row.callee_role === 'restaurant' && (await this.isMember(userId, order.restaurant_id))) ||
      (row.callee_role === 'customer' && order.customer_id === userId) ||
      (row.callee_role === 'rider' && order.rider_id === userId);
    if (!isCaller && !isCallee) throw AppError.notFound('Call');
    return { row, order };
  }

  private async order(orderId: string): Promise<OrderParties> {
    const order = await this.db
      .selectFrom('orders as o')
      .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
      .select([
        'o.id',
        'o.short_code',
        'o.status',
        'o.dispatch_status',
        'o.customer_id',
        'o.rider_id',
        'o.restaurant_id',
        'o.delivered_at',
        'r.name as restaurant_name',
      ])
      .where('o.id', '=', orderId)
      .executeTakeFirst();
    if (!order) throw AppError.notFound('Order');
    return order;
  }

  private async roleOf(userId: string, order: OrderParties): Promise<CallParty | null> {
    if (order.customer_id === userId) return 'customer';
    if (order.rider_id === userId) return 'rider';
    return (await this.isMember(userId, order.restaurant_id)) ? 'restaurant' : null;
  }

  private async isMember(userId: string, restaurantId: string) {
    const m = await this.db
      .selectFrom('restaurant_members')
      .select('user_id')
      .where('restaurant_id', '=', restaurantId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return !!m;
  }

  /** Masked display name: first name only for people, the outlet name for restaurants. */
  private async nameFor(role: CallParty, userId: string | null, order: OrderParties) {
    if (role === 'restaurant') return order.restaurant_name;
    const fallback = role === 'rider' ? 'Your delivery partner' : 'Customer';
    if (!userId) return fallback;
    const p = await this.db
      .selectFrom('profiles')
      .select('full_name')
      .where('id', '=', userId)
      .executeTakeFirst();
    const first = p?.full_name?.trim().split(/\s+/)[0];
    if (!first) return fallback;
    return role === 'rider' ? `${first} · Delivery partner` : `${first} · Customer`;
  }

  private async publishToCallee(
    row: CallRow,
    order: OrderParties,
    event: string,
    payload: Record<string, unknown>,
  ) {
    const topic =
      row.callee_role === 'restaurant'
        ? topics.restaurant(order.restaurant_id)
        : topics.user(row.callee_id!);
    await this.realtime.publish({ topic, event, payload }).catch((err: Error) =>
      this.logger.warn(`call signal ${event} failed: ${err.message}`),
    );
  }

  private async ringPush(row: CallRow, order: OrderParties, callerName: string) {
    const message = {
      title: callerName,
      body: `Incoming Bocardo call · Order #${order.short_code}`,
      channel: 'calls' as const,
      ttlSeconds: RING_TIMEOUT_S,
      data: { type: 'call', callId: row.id, orderId: order.id, callerName },
    };
    if (row.callee_role === 'restaurant')
      return this.notifications.notifyRestaurantStaff(order.restaurant_id, message);
    return this.notifications.notifyUser(
      row.callee_id!,
      row.callee_role === 'rider' ? 'rider' : 'customer',
      message,
    );
  }
}

function assertSdp(sdp: string) {
  if (!sdp || sdp.length > MAX_SDP_BYTES || !sdp.startsWith('v=0'))
    throw AppError.badRequest('BAD_SDP', 'Invalid session description');
}
