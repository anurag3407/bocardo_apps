import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectActiveOrders, intentKey, kitchenOptions } from './order-policy';

describe('kitchen actions', () => {
  it('separates manual decisions from auto-accepted tickets', () => {
    const incoming = kitchenOptions({ status: 'PLACED', prepMinutes: null }, 'staff', 18);
    assert.equal(incoming.accepting, true);
    assert.equal(incoming.preparing, false);
    assert.equal(incoming.prepMinutes, 18);
    const cooking = kitchenOptions({ status: 'ACCEPTED', prepMinutes: 20 }, 'staff', 18);
    assert.equal(cooking.accepting, false);
    assert.equal(cooking.preparing, true);
    assert.equal(cooking.canCancel, false);
    assert.equal(cooking.extension, 10);
  });

  it('matches the API prep limits, including the final short extension', () => {
    const values = [109, 110, 111, 115, 116, 119, 120];
    assert.deepEqual(values.map((prepMinutes) => kitchenOptions({ status: 'ACCEPTED', prepMinutes }, 'manager', 18).extension), [10, 10, 9, 5, 0, 0, 0]);
    assert.equal(kitchenOptions({ status: 'PLACED', prepMinutes: null }, 'manager', 0).prepMinutes, 5);
    assert.equal(kitchenOptions({ status: 'PLACED', prepMinutes: 170 }, 'manager', 20).prepMinutes, 120);
  });

  it('allows managers but not staff to cancel before pickup; no call after hand-off', () => {
    const ready = { status: 'READY', prepMinutes: 10 } as const;
    assert.equal(kitchenOptions(ready, 'staff', 20).canCancel, false);
    assert.equal(kitchenOptions(ready, 'manager', 20).canCancel, true);
    assert.equal(kitchenOptions(ready, 'owner', 20).canCancel, true);
    for (const status of ['PICKED_UP', 'DELIVERED', 'CANCELLED', 'REJECTED'] as const) {
      const options = kitchenOptions({ status, prepMinutes: 30 }, 'owner', 30);
      assert.equal(options.canCancel || options.canCall || options.preparing || options.ready || options.accepting, false);
    }
  });

  it('keeps retries of one extension idempotent without blocking a later extension', () => {
    const visible = { id: 'A', prepMinutes: 20 };
    const add = { kind: 'extend', extraMinutes: 10 } as const;
    assert.equal(intentKey(visible, add), intentKey({ ...visible }, add));
    assert.notEqual(intentKey(visible, add), intentKey({ ...visible, prepMinutes: 30 }, add));
    assert.notEqual(intentKey(visible, add), intentKey(visible, { kind: 'ready' }));
  });

  it('fetches beyond the first 50 entries, deduplicating changed page boundaries', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => ({ id: String(i) }));
    const result = await collectActiveOrders(async (cursor) => cursor
      ? { items: ids.slice(49), nextCursor: null }
      : { items: ids.slice(0, 50), nextCursor: 'more' });
    assert.deepEqual(result, ids);
  });

  it('rejects a looping cursor instead of polling forever', async () => {
    await assert.rejects(collectActiveOrders(async () => ({ items: [], nextCursor: 'loop' })), /refresh/);
  });
});
