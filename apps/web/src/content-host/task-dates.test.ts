import { describe, expect, it } from 'vitest';
import { nextDue, reminderAtMs } from './task-dates';

describe('nextDue', () => {
  it('skips the weekend', () =>
    expect(nextDue({ date: '2027-01-01', time: '09:00' }, 'weekday', null, '2027-01-01')).toEqual({
      date: '2027-01-04',
      time: '09:00',
    }));
  it('returns to the 31st after February', () => {
    const feb = nextDue({ date: '2027-01-31', time: null }, 'monthly', 31, '2027-01-31');
    expect(feb.date).toBe('2027-02-28');
    expect(nextDue(feb, 'monthly', 31, '2027-02-28').date).toBe('2027-03-31');
  });
  it('jumps past missed dates', () =>
    expect(nextDue({ date: '2026-12-01', time: null }, 'daily', null, '2026-12-23').date).toBe(
      '2026-12-24',
    ));
  it('keeps the weekday when catching up on a weekly task', () =>
    expect(nextDue({ date: '2026-12-02', time: null }, 'weekly', null, '2026-12-23').date).toBe(
      '2026-12-30',
    ));
  it('advances one calendar day across a DST change', () =>
    expect(nextDue({ date: '2027-03-13', time: '09:00' }, 'daily', null, '2027-03-13')).toEqual({
      date: '2027-03-14',
      time: '09:00',
    }));
});

describe('reminderAtMs', () => {
  const base = { due: { date: '2027-01-05', time: null }, remindBeforeMin: 0, snoozedUntil: null };
  it('uses 09:00 for date-only tasks', () =>
    expect(reminderAtMs(base)).toBe(new Date(2027, 0, 5, 9, 0).getTime()));
  it('prefers the snooze time', () => expect(reminderAtMs({ ...base, snoozedUntil: 42 })).toBe(42));
  it('is null without a reminder', () =>
    expect(reminderAtMs({ ...base, remindBeforeMin: null })).toBeNull());
});
