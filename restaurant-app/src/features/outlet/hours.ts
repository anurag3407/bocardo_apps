export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export type Shift = { opensAt: string; closesAt: string };
type Slot = Shift & { dayOfWeek: number };
const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;

export function weekFromSlots(slots: Slot[]): Shift[][] {
  return DAYS.map((_, i) => {
    const day = slots.filter((slot) => slot.dayOfWeek === i);
    return day.length ? day.map(({ opensAt, closesAt }) => ({ opensAt, closesAt })) : [{ opensAt: '', closesAt: '' }];
  });
}

/** Save replaces the full schedule. Never silently drop half-entered or invalid slots. */
export function buildSchedule(week: Shift[][]): Slot[] {
  const slots: Slot[] = [];
  week.forEach((day, dayOfWeek) => {
    day.forEach((shift) => {
      const opensAt = shift.opensAt.trim();
      const closesAt = shift.closesAt.trim();
      if (!opensAt && !closesAt) return;
      if (!validTime.test(opensAt) || !validTime.test(closesAt)) {
        throw new Error(DAYS[dayOfWeek] + ': enter both times in 24-hour format, e.g. 09:30 and 22:00, or leave both blank.');
      }
      slots.push({ dayOfWeek, opensAt, closesAt });
    });
  });
  if (slots.length > 28) throw new Error('Keep the weekly schedule to 28 shifts or fewer.');
  return slots;
}
