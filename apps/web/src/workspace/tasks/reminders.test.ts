import { describe, expect, it, vi } from 'vitest';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { TaskRecord } from '../../content-host/task-types';
import { createReminderLoop, notificationText, type ReminderAlert } from './reminders';

const NOW = new Date(2026, 11, 23, 10, 0).getTime();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** A task whose reminder fires at `at`, last edited well before that. */
const remindAt = (id: string, at: number, over: Partial<TaskRecord> = {}): TaskRecord =>
  makeTask({ id, snoozedUntil: at, updatedAt: NOW - 90 * DAY, ...over });

const setup = (claim: (id: string, at: number) => Promise<boolean> = async () => true) => {
  let now = NOW;
  let timer: { fn: () => void; at: number } | null = null;
  const alerts: ReminderAlert[] = [];
  const delays: number[] = [];
  const claimed = vi.fn(claim);
  const loop = createReminderLoop({
    now: () => now,
    setTimer: (fn, ms) => {
      delays.push(ms);
      timer = { fn, at: now + ms };
      return timer;
    },
    clearTimer: (h) => {
      if (timer === h) timer = null;
    },
    claim: claimed,
    alert: (a) => alerts.push(a),
  });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  /** Advance the clock, running each timer when it comes due. */
  const advance = async (ms: number): Promise<void> => {
    const end = now + ms;
    await settle();
    while (timer !== null && (timer as { at: number }).at <= end) {
      const due: { fn: () => void; at: number } = timer;
      timer = null;
      now = due.at;
      due.fn();
      await settle();
    }
    now = end;
  };
  const jump = (ms: number): void => {
    now += ms;
  };
  const seen = () => alerts.map((a) => [a.kind, a.items.map((i) => i.taskId)]);
  return { loop, claimed, delays, advance, jump, settle, seen, hasTimer: () => timer !== null };
};

describe('reminder loop', () => {
  it('fires once, at the due time', async () => {
    const t = setup();
    const tasks = [remindAt('a', NOW + 10 * MIN)];
    t.loop.update(tasks);
    await t.advance(10 * MIN - 1);
    expect(t.seen()).toEqual([]);
    await t.advance(1);
    expect(t.seen()).toEqual([['due', ['a']]]);
    t.loop.update([...tasks]);
    t.loop.check();
    await t.advance(DAY);
    expect(t.seen()).toHaveLength(1);
    expect(t.claimed).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when another tab holds the claim', async () => {
    const t = setup(async () => false);
    t.loop.update([remindAt('a', NOW)]);
    await t.advance(MIN);
    expect(t.seen()).toEqual([]);
  });

  it('gathers reminders missed while closed into one summary, oldest first', async () => {
    const t = setup();
    t.loop.update([
      remindAt('b', NOW - 60 * MIN),
      remindAt('a', NOW - DAY),
      remindAt('c', NOW - 6 * MIN),
      remindAt('just-now', NOW - 4 * MIN),
    ]);
    await t.settle();
    expect(t.seen()).toEqual([
      ['due', ['just-now']],
      ['missed', ['a', 'b', 'c']],
    ]);
  });

  it('fires again at the new time after a snooze', async () => {
    const t = setup();
    t.loop.update([remindAt('a', NOW)]);
    await t.settle();
    t.loop.update([remindAt('a', NOW + 10 * MIN, { updatedAt: NOW })]);
    await t.advance(10 * MIN);
    expect(t.seen()).toEqual([
      ['due', ['a']],
      ['due', ['a']],
    ]);
  });

  it('ignores done and deleted tasks, and a reminder already past when it was set', async () => {
    const t = setup();
    t.loop.update([
      remindAt('done', NOW, { doneAt: 1 }),
      remindAt('deleted', NOW, { deletedAt: 1 }),
      remindAt('set-late', NOW - 60 * MIN, { updatedAt: NOW }),
    ]);
    await t.advance(MIN);
    expect(t.claimed).not.toHaveBeenCalled();
  });

  it('retries a claim that got no answer', async () => {
    let calls = 0;
    const t = setup(async () => {
      calls += 1;
      if (calls === 1) throw new Error('no answer');
      return true;
    });
    t.loop.update([remindAt('a', NOW)]);
    await t.advance(MIN);
    expect(t.seen()).toEqual([['due', ['a']]]);
  });

  it('re-arms long waits instead of overflowing setTimeout', async () => {
    const t = setup();
    t.loop.update([remindAt('a', NOW + 40 * DAY)]);
    await t.advance(40 * DAY);
    expect(Math.max(...t.delays)).toBeLessThanOrEqual(DAY);
    expect(t.seen()).toEqual([['due', ['a']]]);
  });

  it('catches up on check() when a throttled tab wakes', async () => {
    const t = setup();
    t.loop.update([remindAt('a', NOW + MIN)]);
    t.jump(2 * MIN);
    t.loop.check();
    await t.settle();
    expect(t.seen()).toEqual([['due', ['a']]]);
  });

  it('stops after dispose, even with a claim in flight', async () => {
    let answer: (v: boolean) => void = () => {};
    const t = setup(() => new Promise((resolve) => (answer = resolve)));
    t.loop.update([remindAt('a', NOW), remindAt('b', NOW + MIN)]);
    t.loop.dispose();
    answer(true);
    await t.settle();
    expect(t.seen()).toEqual([]);
    expect(t.hasTimer()).toBe(false);
  });
});

describe('notificationText', () => {
  const one = [makeTask({ title: 'Call the lab' })];
  it('names a single task', () => expect(notificationText('due', one, false)).toBe('Call the lab'));
  it('never names a task in privacy mode', () =>
    expect(notificationText('due', one, true)).toBe('A reminder is due'));
  it('counts several', () => {
    const two = [...one, makeTask({ id: 'b' })];
    expect(notificationText('due', two, false)).toBe('2 reminders are due');
    expect(notificationText('missed', two, false)).toBe('2 reminders came up while you were away');
    expect(notificationText('missed', one, true)).toBe('1 reminder came up while you were away');
  });
});
