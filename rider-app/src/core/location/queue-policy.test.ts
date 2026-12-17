import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { afterUpload, restoreQueue } from './queue-policy';

describe('location queue isolation', () => {
  const points = [1000, 2000].map((time) => ({ recordedAt: new Date(time).toISOString() }));
  const saved = JSON.stringify({ owner: 'A', points });
  it('drops unsigned legacy data, corrupt data and queues belonging to a different rider', () => {
    for (const raw of [JSON.stringify(points), null, 'not JSON', saved]) {
      assert.deepEqual(restoreQueue(raw, 'B', 1), []);
    }
  });
  it('never replays a point from an earlier shift', () => {
    assert.deepEqual(restoreQueue(saved, 'A', 1500), points.slice(1));
    assert.deepEqual(restoreQueue(saved, 'A', 2001), []);
  });
  it('keeps new pings on overflow while an older batch is in flight', () => {
    const batch = [0, 1, 2];
    assert.deepEqual(afterUpload([2, 3, 4, 5], batch), [3, 4, 5]);
  });
});
