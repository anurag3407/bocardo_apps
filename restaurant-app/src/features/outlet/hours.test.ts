import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchedule, weekFromSlots } from './hours';

describe('outlet schedule', () => {
  it('keeps split shifts, all-day service and overnight hours intact', () => {
    const hours = [
      { dayOfWeek: 1, opensAt: '09:30', closesAt: '13:00' },
      { dayOfWeek: 1, opensAt: '18:00', closesAt: '02:00' },
      { dayOfWeek: 3, opensAt: '00:00', closesAt: '00:00' },
    ];
    assert.deepEqual(buildSchedule(weekFromSlots(hours)), hours);
    assert.deepEqual(buildSchedule(weekFromSlots([])), []);
  });
  it('does not silently remove another shift for one invalid entry', () => {
    const week = weekFromSlots([{ dayOfWeek: 6, opensAt: '15:00', closesAt: '20:00' }]);
    for (const bad of ['', '25:00', '11:60', '8:30']) {
      week[1] = [{ opensAt: '11:00', closesAt: bad }];
      assert.throws(() => buildSchedule(week), /Mon:/);
    }
  });
  it('enforces the 28-shift limit', () => {
    const week = weekFromSlots([]);
    week[0] = Array.from({ length: 29 }, () => ({ opensAt: '12:00', closesAt: '15:00' }));
    assert.throws(() => buildSchedule(week), /28/);
  });
});
