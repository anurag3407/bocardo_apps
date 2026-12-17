import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canCompleteDelivery, canRetryOffer, cleanOtp, mayReceiveOffer, secondsUntil } from './duty-policy';

describe('duty and delivery controls', () => {
  it('never resurrects a cached offer after going offline, losing approval or taking a trip', () => {
    const state = { online: true, approved: true, checkingTrip: false, hasTrip: false, changingDuty: false, syncFailed: false };
    assert.equal(mayReceiveOffer(state), true);
    for (const key of Object.keys(state) as (keyof typeof state)[]) {
      assert.equal(mayReceiveOffer({ ...state, [key]: !state[key] }), false, key);
    }
  });

  it('uses the full final second and treats invalid timestamps as expired', () => {
    assert.equal(secondsUntil(new Date(1000).toISOString(), 999), 1);
    assert.equal(secondsUntil(new Date(1000).toISOString(), 1000), 0);
    assert.equal(secondsUntil('invalid', 1), 0);
  });

  it('permits network retries only while the offer is still live', () => {
    const deadline = new Date(50_000).toISOString();
    for (const status of [0, 408, 429, 503]) {
      assert.equal(canRetryOffer(status, deadline, 49_999), true);
      assert.equal(canRetryOffer(status, deadline, 50_000), false);
    }
    for (const status of [400, 401, 403, 404, 409]) assert.equal(canRetryOffer(status, deadline, 1), false);
  });

  it('accepts exactly four digits, preserving leading zeroes', () => {
    assert.equal(cleanOtp(' 0-1 2a34'), '0123');
    assert.equal(cleanOtp('a23b'), '23');
  });

  it('requires cash confirmation only for cash due and enforces required proof', () => {
    const ready = { otp: '0123', cashDue: true, cashConfirmed: true, photoRequired: true, photoUploaded: true, uploading: false };
    assert.equal(canCompleteDelivery(ready), true);
    for (const change of [{ otp: '012x' }, { otp: '123' }, { cashConfirmed: false }, { photoUploaded: false }, { uploading: true }]) {
      assert.equal(canCompleteDelivery({ ...ready, ...change }), false);
    }
    assert.equal(canCompleteDelivery({ ...ready, cashDue: false, cashConfirmed: false, photoRequired: false, photoUploaded: false }), true);
  });
});
