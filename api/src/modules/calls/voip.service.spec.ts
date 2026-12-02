jest.mock('kysely', () => ({ sql: () => ({}) }));

import { AppError } from '../../common/errors/app-error';
import type { Env } from '../../config/env';
import { VoipService } from './voip.service';

const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n';

const ORDER: {
  id: string; short_code: string; status: string; dispatch_status: string; customer_id: string;
  rider_id: string | null; restaurant_id: string; restaurant_name: string; delivered_at: Date | null;
} = {
  id: 'order-1',
  short_code: 'BRC123',
  status: 'PICKED_UP',
  dispatch_status: 'PICKED',
  customer_id: 'cust-1',
  rider_id: 'rider-1',
  restaurant_id: 'rest-1',
  restaurant_name: 'Biryani Bros',
  delivered_at: null,
};

type Row = {
  id: string;
  order_id: string;
  caller_id: string;
  caller_role: string;
  callee_role: string;
  callee_id: string | null;
  status: string;
  created_at: Date;
  answered_at: Date | null;
};

const ringing = (over: Partial<Row> = {}): Row => ({
  id: 'call-1',
  order_id: 'order-1',
  caller_id: 'cust-1',
  caller_role: 'customer',
  callee_role: 'rider',
  callee_id: 'rider-1',
  status: 'ringing',
  created_at: new Date(),
  answered_at: null,
  ...over,
});

/**
 * Minimal chainable stand-in for the Kysely builder: every builder method returns the chain,
 * and the terminal call asks `resolve(table, op)` for its result.
 */
function fakeDb(resolve: (table: string, op: 'select' | 'update' | 'insert', set?: unknown) => unknown) {
  const updates: { table: string; set: unknown }[] = [];
  const chain = (table: string, op: 'select' | 'update' | 'insert') => {
    let set: unknown;
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'selectAll', 'where', 'whereRef', 'innerJoin', 'orderBy', 'limit', 'returningAll'])
      c[m] = () => c;
    c.values = (v: unknown) => {
      set = v;
      return c;
    };
    c.set = (v: unknown) => {
      set = v;
      if (op === 'update') updates.push({ table, set: v });
      return c;
    };
    c.executeTakeFirst = async () => resolve(table, op, set);
    c.executeTakeFirstOrThrow = async () => resolve(table, op, set);
    c.execute = async () => resolve(table, op, set);
    return c;
  };
  return {
    db: {
      selectFrom: (t: string) => chain(t, 'select'),
      updateTable: (t: string) => chain(t, 'update'),
      insertInto: (t: string) => chain(t, 'insert'),
    },
    updates,
  };
}

function setup(opts: { row?: Row; live?: Row; claim?: Row | undefined; order?: Partial<typeof ORDER>; member?: boolean; incr?: number } = {}) {
  const order = { ...ORDER, ...opts.order };
  const { db, updates } = fakeDb((table, op, set) => {
    if (table === 'orders as o') return order;
    if (table === 'profiles') return { full_name: 'Ravi Kumar' };
    if (table === 'restaurant_members') return opts.member ? { user_id: 'staff-1' } : undefined;
    if (table === 'call_logs' && op === 'select') return opts.row ?? opts.live;
    if (table === 'call_logs' && op === 'insert') {
      const v = set as { callee_role: string; callee_id: string | null };
      return ringing({ callee_role: v.callee_role, callee_id: v.callee_id });
    }
    if (table === 'call_logs' && op === 'update') return 'claim' in opts ? opts.claim : { numUpdatedRows: 1n };
    return undefined;
  });
  const kv = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    incr: jest.fn(async () => opts.incr ?? 1),
  };
  const realtime = { publish: jest.fn(async () => undefined) };
  const notifications = { notifyUser: jest.fn(async () => undefined), notifyRestaurantStaff: jest.fn(async () => undefined) };
  const env = { NODE_ENV: 'test', TURN_URLS: 'turn:turn.example.com:3478', TURN_SECRET: 'secret', TURN_CREDENTIAL_TTL_S: 3600 } as unknown as Env;
  const svc = new VoipService(db as never, kv as never, env, realtime as never, notifications as never);
  return { svc, kv, realtime, notifications, updates };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof AppError ? e.code : (e as { status?: number }).status ?? 'unknown';
  }
  return 'resolved';
};

describe('VoipService', () => {
  describe('start', () => {
    it('rings the rider on their private topic and by push, without exposing any number', async () => {
      const { svc, realtime, notifications } = setup();
      const view = await svc.start('cust-1', 'order-1', 'rider');

      expect(view).toMatchObject({ callId: 'call-1', direction: 'outgoing', state: 'ringing', peer: { role: 'rider', name: 'Ravi · Delivery partner' } });
      expect(view.iceServers.some((s) => s.urls.some((u) => u.startsWith('turn:')) && s.username && s.credential)).toBe(true);
      // (ICE credentials carry a 10-digit expiry timestamp, so check everything else)
      expect(JSON.stringify({ ...view, iceServers: [] })).not.toMatch(/\d{10}/);

      expect(realtime.publish).toHaveBeenCalledWith(expect.objectContaining({ topic: 'user:rider-1', event: 'call.incoming' }));
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'rider-1',
        'rider',
        expect.objectContaining({ channel: 'calls', data: expect.objectContaining({ type: 'call', callId: 'call-1' }) }),
      );
    });

    it('rings every staff device when the restaurant is called', async () => {
      const { svc, notifications, realtime } = setup();
      await svc.start('cust-1', 'order-1', 'restaurant');
      expect(notifications.notifyRestaurantStaff).toHaveBeenCalledWith('rest-1', expect.objectContaining({ channel: 'calls' }));
      expect(realtime.publish).toHaveBeenCalledWith(expect.objectContaining({ topic: 'restaurant:rest-1', event: 'call.incoming' }));
    });

    it('refuses strangers, disallowed pairs and calls before a rider is assigned', async () => {
      expect(await code(setup().svc.start('someone-else', 'order-1', 'rider'))).toBe('NOT_FOUND');
      expect(await code(setup({ order: { rider_id: null } }).svc.start('cust-1', 'order-1', 'rider'))).toBe('CALL_NOT_ALLOWED');
      expect(await code(setup({ order: { status: 'CANCELLED' } }).svc.start('cust-1', 'order-1', 'rider'))).toBe('CALL_NOT_ALLOWED');
    });

    it('rate limits repeated attempts', async () => {
      const { svc } = setup({ incr: 7 });
      expect(await code(svc.start('cust-1', 'order-1', 'rider'))).not.toBe('resolved');
    });

    it('reports a busy line when someone else on the order is already on a call', async () => {
      const { svc } = setup({ live: ringing({ caller_id: 'rider-1', caller_role: 'rider', callee_role: 'customer', callee_id: 'cust-1' }) });
      expect(await code(svc.start('cust-1', 'order-1', 'restaurant'))).toBe('LINE_BUSY');
    });

    it('re-opens the same ringing call on a second tap instead of creating another', async () => {
      const { svc, realtime } = setup({ live: ringing() });
      const view = await svc.start('cust-1', 'order-1', 'rider');
      expect(view.callId).toBe('call-1');
      expect(realtime.publish).not.toHaveBeenCalled();
    });
  });

  describe('offer', () => {
    it('only the caller may send the offer, and it must be a real SDP', async () => {
      expect(await code(setup({ row: ringing() }).svc.offer('rider-1', 'call-1', SDP))).toBe('FORBIDDEN');
      expect(await code(setup({ row: ringing() }).svc.offer('cust-1', 'call-1', 'not an sdp'))).toBe('BAD_SDP');
      expect(await code(setup({ row: ringing({ status: 'completed' }) }).svc.offer('cust-1', 'call-1', SDP))).toBe('CALL_OVER');
    });

    it('stores the offer briefly and relays it to the callee', async () => {
      const { svc, kv, realtime } = setup({ row: ringing() });
      await svc.offer('cust-1', 'call-1', SDP);
      expect(kv.set).toHaveBeenCalledWith('voip:call-1:offer', SDP, { ttlSeconds: 120 });
      expect(realtime.publish).toHaveBeenCalledWith({ topic: 'user:rider-1', event: 'call.offer', payload: { callId: 'call-1', sdp: SDP } });
    });
  });

  describe('answer', () => {
    it('the first device to answer wins; later ones get CALL_OVER', async () => {
      const lost = setup({ row: ringing({ callee_role: 'restaurant', callee_id: null, status: 'active' }), claim: undefined, member: true });
      expect(await code(lost.svc.answer('staff-1', 'call-1', SDP))).toBe('CALL_OVER');

      const won = setup({
        row: ringing({ callee_role: 'restaurant', callee_id: null }),
        claim: ringing({ callee_role: 'restaurant', callee_id: 'staff-1', status: 'active', answered_at: new Date() }),
        member: true,
      });
      const view = await won.svc.answer('staff-1', 'call-1', SDP);
      expect(view).toMatchObject({ direction: 'incoming', state: 'active' });
      expect(won.realtime.publish).toHaveBeenCalledWith(
        { topic: 'user:cust-1', event: 'call.answered', payload: { callId: 'call-1', sdp: SDP } },
        { topic: 'restaurant:rest-1', event: 'call.taken', payload: { callId: 'call-1', by: 'staff-1' } },
      );
    });

    it('the caller cannot answer their own call, and outsiders cannot see it', async () => {
      expect(await code(setup({ row: ringing() }).svc.answer('cust-1', 'call-1', SDP))).toBe('FORBIDDEN');
      expect(await code(setup({ row: ringing() }).svc.answer('stranger', 'call-1', SDP))).toBe('NOT_FOUND');
    });
  });

  describe('end', () => {
    it('a caller hanging up while ringing cancels and notifies both sides', async () => {
      const { svc, updates, realtime, kv } = setup({ row: ringing() });
      await svc.end('cust-1', 'call-1', 'hangup');
      expect(updates.at(-1)?.set).toMatchObject({ status: 'cancelled', duration_seconds: 0 });
      expect(kv.del).toHaveBeenCalledWith('voip:call-1:offer', 'voip:call-1:answer');
      const topicsSent = (realtime.publish.mock.calls[0] as unknown as { topic: string }[]).map((m) => m.topic);
      expect(topicsSent).toEqual(['user:cust-1', 'user:rider-1']);
    });

    it('ending an answered call completes it with its duration', async () => {
      const { svc, updates } = setup({ row: ringing({ status: 'active', answered_at: new Date(Date.now() - 65_000) }) });
      await svc.end('rider-1', 'call-1');
      expect(updates.at(-1)?.set).toMatchObject({ status: 'completed' });
      expect((updates.at(-1)?.set as { duration_seconds: number }).duration_seconds).toBeGreaterThanOrEqual(64);
    });

    it('is a no-op for calls that already ended', async () => {
      const { svc, updates, realtime } = setup({ row: ringing({ status: 'missed' }) });
      await svc.end('cust-1', 'call-1');
      expect(updates).toHaveLength(0);
      expect(realtime.publish).not.toHaveBeenCalled();
    });
  });
});
