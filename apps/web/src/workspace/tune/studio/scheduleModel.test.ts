import type { ChronotypeWindow } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import {
  addWindow,
  findOverlaps,
  hoursOf,
  MAX_LABEL_CHARS,
  MAX_WINDOWS,
  removeWindow,
  updateWindow,
  validateSchedule,
  validateWindow,
} from './scheduleModel';

const win = (
  id: string,
  startHourLocal: number,
  endHourLocal: number,
  extra: Partial<ChronotypeWindow> = {},
): ChronotypeWindow => ({
  id,
  label: 'Morning',
  startHourLocal,
  endHourLocal,
  presetId: 'focus',
  ...extra,
});

describe('validateWindow', () => {
  it('accepts a well-formed window', () => {
    expect(validateWindow(win('a', 7, 9))).toEqual([]);
  });

  it('rejects start === end', () => {
    expect(validateWindow(win('a', 7, 7)).map((i) => i.field)).toEqual(['end']);
  });

  it('rejects hours outside 0..23 and fractional hours', () => {
    expect(validateWindow(win('a', -1, 9)).map((i) => i.field)).toEqual(['start']);
    expect(validateWindow(win('a', 7, 24)).map((i) => i.field)).toEqual(['end']);
    expect(validateWindow(win('a', 7.5, 9)).map((i) => i.field)).toEqual(['start']);
  });

  it('rejects empty and over-long labels', () => {
    expect(validateWindow(win('a', 7, 9, { label: '   ' })).map((i) => i.field)).toEqual(['label']);
    const long = 'x'.repeat(MAX_LABEL_CHARS + 1);
    const issues = validateWindow(win('a', 7, 9, { label: long }));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain(String(MAX_LABEL_CHARS));
    expect(validateWindow(win('a', 7, 9, { label: 'x'.repeat(MAX_LABEL_CHARS) }))).toEqual([]);
  });

  it('rejects an unknown preset', () => {
    const bad = { ...win('a', 7, 9), presetId: 'turbo' } as unknown as ChronotypeWindow;
    expect(validateWindow(bad).map((i) => i.field)).toEqual(['preset']);
  });
});

describe('hoursOf / findOverlaps', () => {
  it('treats the end hour as exclusive and wraps past midnight', () => {
    expect(hoursOf(win('a', 7, 9))).toEqual([7, 8]);
    expect(hoursOf(win('a', 22, 1))).toEqual([22, 23, 0]);
  });

  it('reports overlapping pairs, including across midnight', () => {
    const windows = [win('a', 7, 9), win('b', 8, 10), win('c', 9, 11), win('d', 23, 8)];
    expect(findOverlaps(windows)).toEqual([
      ['a', 'b'],
      ['a', 'd'],
      ['b', 'c'],
    ]);
  });

  it('adjacent windows do not overlap', () => {
    expect(findOverlaps([win('a', 7, 9), win('b', 9, 11)])).toEqual([]);
  });
});

describe('validateSchedule', () => {
  it('collects per-window issues and overlap issues by window id', () => {
    const result = validateSchedule([win('a', 7, 9), win('b', 8, 8), win('c', 8, 10)]);
    expect(result.get('b')?.map((i) => i.field)).toEqual(['end']);
    expect(result.get('a')?.map((i) => i.field)).toEqual(['overlap']);
    expect(result.get('c')?.[0]?.message).toContain('Morning');
    expect(validateSchedule([win('a', 7, 9)]).size).toBe(0);
  });
});

describe('add / remove / update (immutability)', () => {
  it('addWindow returns a new array with an injected id and never mutates', () => {
    const before = Object.freeze([win('a', 7, 9)]);
    const next = addWindow(
      before,
      { label: 'Evening', startHourLocal: 18, endHourLocal: 22, presetId: 'essential' },
      () => 'new-id',
    );
    expect(next).not.toBe(before);
    expect(before).toHaveLength(1);
    expect(next.map((w) => w.id)).toEqual(['a', 'new-id']);
    expect(next[1]).toMatchObject({ label: 'Evening', presetId: 'essential' });
  });

  it('addWindow refuses past the window cap', () => {
    const full = Array.from({ length: MAX_WINDOWS }, (_, i) => win(`w${i}`, 0, 1));
    expect(addWindow(full, win('x', 2, 3), () => 'x')).toBe(full);
  });

  it('removeWindow and updateWindow return new arrays', () => {
    const before = Object.freeze([win('a', 7, 9), win('b', 18, 20)]);
    const removed = removeWindow(before, 'a');
    expect(removed.map((w) => w.id)).toEqual(['b']);
    expect(before).toHaveLength(2);
    const updated = updateWindow(before, 'b', { endHourLocal: 21 });
    expect(updated[1]?.endHourLocal).toBe(21);
    expect(before[1]?.endHourLocal).toBe(20);
    expect(updated[0]).toBe(before[0]);
    // An unknown id changes nothing.
    expect(updateWindow(before, 'zzz', { label: 'x' })).toEqual(before);
  });
});
