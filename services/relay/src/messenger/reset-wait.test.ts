import { describe, expect, it } from 'vitest';
import {
  earliestAt,
  STARTS_WINDOW_MS,
  type StoredWait,
  startsOf,
  USABLE_MS,
  USED_MS,
  usableUntilOf,
  WAIT_MS,
  type WaitFacts,
  waitState,
} from './reset-wait.js';

const T0 = Date.UTC(2026, 11, 24, 20, 40);
const DAY = 24 * 60 * 60 * 1000;
/** Made at T0, begun 5 seconds later when the mail server had taken the email. */
const wait = (changes: Partial<StoredWait> = {}): StoredWait => ({
  createdAt: T0,
  endsAt: T0 + 5_000 + WAIT_MS,
  usableUntil: T0 + 5_000 + WAIT_MS + USABLE_MS,
  reason: null,
  firstUsedAt: null,
  ...changes,
});
const at = (now: number, changes: Partial<WaitFacts> = {}): WaitFacts => ({
  now,
  lastFactorChangeAt: null,
  accountAllowed: true,
  ...changes,
});
const ENDS = wait().endsAt;
const USABLE = wait().usableUntil;

describe('the state of a wait', () => {
  it('waits for 24 hours and not a millisecond less', () => {
    expect(waitState(wait(), at(T0))).toEqual({ kind: 'waiting', endsAt: ENDS });
    expect(waitState(wait(), at(ENDS - 1))).toEqual({ kind: 'waiting', endsAt: ENDS });
    expect(waitState(wait(), at(ENDS))).toEqual({ kind: 'ready', usableUntil: USABLE });
  });

  it('can be used for 7 days, and is over then', () => {
    expect(waitState(wait(), at(USABLE - 1))).toEqual({ kind: 'ready', usableUntil: USABLE });
    expect(waitState(wait(), at(USABLE))).toEqual({ kind: 'over', reason: 'expired' });
  });

  it('can be used for 24 hours more after its first use, and never beyond its 7 days', () => {
    const early = wait({ firstUsedAt: ENDS + 1_000 });
    expect(usableUntilOf(early)).toBe(ENDS + 1_000 + USED_MS);
    expect(waitState(early, at(ENDS + 1_000 + USED_MS - 1))).toEqual({
      kind: 'ready',
      usableUntil: ENDS + 1_000 + USED_MS,
    });
    expect(waitState(early, at(ENDS + 1_000 + USED_MS))).toEqual({
      kind: 'over',
      reason: 'expired',
    });
    const late = wait({ firstUsedAt: USABLE - 1_000 });
    expect(usableUntilOf(late)).toBe(USABLE);
    expect(waitState(late, at(USABLE))).toEqual({ kind: 'over', reason: 'expired' });
  });

  it('is over when a factor changed since the row was made, not only since it began', () => {
    const changed = (lastFactorChangeAt: number) =>
      waitState(wait(), at(ENDS, { lastFactorChangeAt }));
    expect(changed(T0 - 1)).toEqual({ kind: 'ready', usableUntil: USABLE });
    // While the email was on its way, and in the very moment the row was made.
    expect(changed(T0)).toEqual({ kind: 'over', reason: 'factor_changed' });
    expect(changed(T0 + 2_000)).toEqual({ kind: 'over', reason: 'factor_changed' });
    expect(changed(ENDS)).toEqual({ kind: 'over', reason: 'factor_changed' });
    // Also while it still waits.
    expect(waitState(wait(), at(T0 + 10_000, { lastFactorChangeAt: T0 + 9_000 }))).toEqual({
      kind: 'over',
      reason: 'factor_changed',
    });
  });

  it('is over when the account may not act, before anything else that is read', () => {
    const facts = at(USABLE + DAY, { accountAllowed: false, lastFactorChangeAt: T0 + 1 });
    expect(waitState(wait(), facts)).toEqual({ kind: 'over', reason: 'account' });
    expect(waitState(wait(), at(T0, { accountAllowed: false }))).toEqual({
      kind: 'over',
      reason: 'account',
    });
  });

  it('keeps the end that is stored, whatever is read later', () => {
    for (const reason of ['stopped', 'continued', 'stronger_used', 'expired'] as const) {
      const facts = at(T0, { accountAllowed: false, lastFactorChangeAt: T0 + 1 });
      expect(waitState(wait({ reason }), facts)).toEqual({ kind: 'over', reason });
    }
  });

  it('puts a changed factor before the time', () => {
    const facts = at(USABLE + 1, { lastFactorChangeAt: T0 + 1 });
    expect(waitState(wait(), facts)).toEqual({ kind: 'over', reason: 'factor_changed' });
  });
});

describe('the starts that are free', () => {
  it('are three, and a start counts for 30 days', () => {
    expect(startsOf(T0, [])).toEqual({ left: 3, oneFrom: null, twoFrom: null });
    const one = [{ at: T0 - DAY, weight: 1 }];
    expect(startsOf(T0, one)).toEqual({ left: 2, oneFrom: null, twoFrom: null });
    expect(startsOf(T0 - DAY + STARTS_WINDOW_MS - 1, one).left).toBe(2);
    expect(startsOf(T0 - DAY + STARTS_WINDOW_MS, one).left).toBe(3);
  });

  it('names the time from which one and two are free', () => {
    const [a, b, c] = [T0 - 3 * DAY, T0 - 2 * DAY, T0 - DAY];
    const starts = (...times: number[]) => times.map((time) => ({ at: time, weight: 1 }));
    expect(startsOf(T0, starts(a, b))).toEqual({
      left: 1,
      oneFrom: null,
      twoFrom: a + STARTS_WINDOW_MS,
    });
    expect(startsOf(T0, starts(c, a, b))).toEqual({
      left: 0,
      oneFrom: a + STARTS_WINDOW_MS,
      twoFrom: b + STARTS_WINDOW_MS,
    });
  });

  it('counts the first of two steps twice, which keeps the second one free', () => {
    expect(startsOf(T0, [{ at: T0 - DAY, weight: 2 }])).toEqual({
      left: 1,
      oneFrom: null,
      twoFrom: T0 - DAY + STARTS_WINDOW_MS,
    });
    const full = [
      { at: T0 - 2 * DAY, weight: 1 },
      { at: T0 - DAY, weight: 2 },
      { at: T0 - DAY + 1, weight: 0 },
    ];
    expect(startsOf(T0, full)).toEqual({
      left: 0,
      oneFrom: T0 - 2 * DAY + STARTS_WINDOW_MS,
      twoFrom: T0 - DAY + STARTS_WINDOW_MS,
    });
  });

  it('never calls a start free too early if more are stored than the limit allows', () => {
    const many = [1, 2, 3, 4].map((days) => ({ at: T0 - days * DAY, weight: 2 }));
    const { left, oneFrom, twoFrom } = startsOf(T0, many);
    expect(left).toBe(0);
    expect(oneFrom).toBe(T0 - 4 * DAY + STARTS_WINDOW_MS);
    expect(twoFrom).toBe(T0 - 4 * DAY + STARTS_WINDOW_MS);
    const none = startsOf(T0, [{ at: T0, weight: 0 }]);
    expect(none).toEqual({ left: 3, oneFrom: null, twoFrom: null });
  });
});

describe('the earliest end', () => {
  it('adds 24 hours for each step that is still to come', () => {
    expect(earliestAt(ENDS, { at: 1, of: 1 })).toBe(ENDS);
    expect(earliestAt(ENDS, { at: 1, of: 2 })).toBe(ENDS + WAIT_MS);
    expect(earliestAt(ENDS, { at: 2, of: 2 })).toBe(ENDS);
    expect(earliestAt(ENDS, { at: 2, of: 1 })).toBe(ENDS);
  });
});
