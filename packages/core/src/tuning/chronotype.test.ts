import { describe, expect, it } from 'vitest';
import { detectChronotype, type PresetSwitch } from './chronotype.js';

/** A preset switch at the given local hour and day index. */
const sw = (
  presetId: PresetSwitch['presetId'],
  localHour: number,
  dayIndex: number,
): PresetSwitch => ({
  presetId,
  localHour,
  dayIndex,
});

describe('detectChronotype — plan §6.1 #3 (>= 4 consistent switches in 7 days)', () => {
  it('emits a morning window proposal for >= 4 focus switches around 09:00 within a 7-day span', () => {
    const switches: readonly PresetSwitch[] = [
      sw('focus', 9, 0),
      sw('focus', 9, 1),
      sw('focus', 9, 3),
      sw('focus', 9, 5),
    ];
    const result = detectChronotype(switches, 14);
    expect(result).not.toBeNull();
    expect(result?.presetId).toBe('focus');
    expect(result?.startHourLocal).toBe(0);
    expect(result?.endHourLocal).toBe(11);
  });

  it('returns null with fewer than 4 consistent switches', () => {
    const switches: readonly PresetSwitch[] = [
      sw('focus', 9, 0),
      sw('focus', 9, 1),
      sw('focus', 9, 2),
    ];
    expect(detectChronotype(switches, 14)).toBeNull();
  });

  it('returns null when 4 switches are spread across more than a 7-day span', () => {
    const switches: readonly PresetSwitch[] = [
      sw('focus', 9, 0),
      sw('focus', 9, 2),
      sw('focus', 9, 5),
      sw('focus', 9, 9), // day 9 - day 0 = 9-day span > 7
    ];
    expect(detectChronotype(switches, 14)).toBeNull();
  });

  it('buckets midday (12-17) switches into a midday window', () => {
    const switches: readonly PresetSwitch[] = [
      sw('markets', 14, 0),
      sw('markets', 14, 1),
      sw('markets', 13, 2),
      sw('markets', 15, 4),
    ];
    const result = detectChronotype(switches, 14);
    expect(result?.presetId).toBe('markets');
    expect(result?.startHourLocal).toBe(12);
    expect(result?.endHourLocal).toBe(17);
  });

  it('buckets evening (18-23) switches into an evening window', () => {
    const switches: readonly PresetSwitch[] = [
      sw('essential', 22, 0),
      sw('essential', 21, 1),
      sw('essential', 22, 2),
      sw('essential', 23, 3),
    ];
    const result = detectChronotype(switches, 14);
    expect(result?.presetId).toBe('essential');
    expect(result?.startHourLocal).toBe(18);
    expect(result?.endHourLocal).toBe(23);
  });

  it('does not conflate different presets: 2 focus + 2 markets in the same window emits nothing', () => {
    const switches: readonly PresetSwitch[] = [
      sw('focus', 9, 0),
      sw('focus', 9, 1),
      sw('markets', 10, 2),
      sw('markets', 10, 3),
    ];
    expect(detectChronotype(switches, 14)).toBeNull();
  });

  it('is deterministic: the same switches yield a deep-equal result twice', () => {
    const switches: readonly PresetSwitch[] = [
      sw('focus', 9, 0),
      sw('focus', 9, 1),
      sw('focus', 9, 3),
      sw('focus', 9, 5),
    ];
    expect(detectChronotype(switches, 14)).toEqual(detectChronotype(switches, 14));
  });

  it('returns null for an empty switch history', () => {
    expect(detectChronotype([], 14)).toBeNull();
  });

  it('orders same-preset groups by window (morning→midday→evening) when both qualify', () => {
    // Same preset 'focus' recurs in TWO buckets; both reach the >=4 threshold inside a 7-day span.
    // The deterministic scan prefers the earlier window (morning) — exercising the window-order
    // comparator (byPreset === 0 → compare bucket order), chronotype.ts line 94.
    const switches: PresetSwitch[] = [
      // morning cluster
      sw('focus', 9, 0),
      sw('focus', 9, 1),
      sw('focus', 9, 2),
      sw('focus', 9, 3),
      // evening cluster (same preset, different window)
      sw('focus', 20, 0),
      sw('focus', 20, 1),
      sw('focus', 20, 2),
      sw('focus', 20, 3),
    ];
    const result = detectChronotype(switches, 14);
    expect(result?.presetId).toBe('focus');
    // Morning wins the deterministic order (00:00–11:59).
    expect(result?.startHourLocal).toBe(0);
    expect(result?.endHourLocal).toBe(11);
  });
});
