import type { KeyProblem, RescueResult, RestoreResult } from '@dayflow/messenger';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ENTER_KEY, restoreFlow } from './restoreFlow';
import { createRestoreSession, type RestoreKeys } from './restoreSession';

type Continued = 'restored' | 'partly' | 'paused';
const RESTORED: RestoreResult = { kind: 'restored', rescue: 'nothing_to_do' };
const problem = (kind: Exclude<KeyProblem['kind'], 'length'>): RestoreResult => ({
  kind: 'problem',
  problem: { kind },
});

/** Answers in this order; the last repeats. */
const fakeKeys = (
  restores: readonly (RestoreResult | Error)[],
  continued: readonly Continued[] = [],
  rescues: readonly (RescueResult | Error)[] = ['nothing_to_do'],
) => {
  const calls: string[] = [];
  const next = <T>(name: string, list: readonly (T | Error)[]): T => {
    const answer = list[Math.min(calls.filter((c) => c === name).length, list.length - 1)];
    calls.push(name);
    if (answer === undefined || answer instanceof Error) throw answer ?? new Error(name);
    return answer;
  };
  const keys: RestoreKeys = {
    checkText: (text) => (text === 'short' ? { kind: 'length', found: 5 } : null),
    restore: async (_text, onProgress) => {
      const answer = next('restore', restores);
      if (answer.kind !== 'problem') onProgress(40);
      return answer;
    },
    continueRestore: async () => next('continue', continued),
    rescue: async () => next('rescue', rescues),
    settleKeptStores: async () => void calls.push('settle'),
  };
  return { keys, calls };
};
const start = (fake: ReturnType<typeof fakeKeys>, reason: 'new_device' | null = 'new_device') => {
  const over = vi.fn();
  const session = createRestoreSession(fake.keys, reason, over);
  return { session, over, now: () => session.state.getSnapshot() };
};
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('removeEventListener', () => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('names each problem and lets the person try again', async () => {
  const fake = fakeKeys([problem('wrong_key'), problem('no_answer'), RESTORED]);
  const { session, now } = start(fake);
  session.submit('short');
  expect(now()).toMatchObject({ screen: 'R1', problem: { kind: 'length', found: 5 }, problems: 1 });
  expect(fake.calls).toEqual([]);
  for (const kind of ['wrong_key', 'no_answer']) {
    session.submit('a key');
    expect(now()).toMatchObject({ screen: 'R1', isChecking: true, problem: null });
    await settled();
    expect(now()).toMatchObject({ screen: 'R1', isChecking: false, problem: { kind } });
  }
  session.submit('a key');
  await settled();
  expect(now()).toEqual({ screen: 'R3', isWhole: true, someLost: false });
});

it('settles old stores only when the person leaves R3', async () => {
  const fake = fakeKeys([{ kind: 'partly', rescue: 'some_lost' }]);
  const { session, over, now } = start(fake);
  session.submit('a key');
  session.setShown(false);
  await settled();
  // It went on without the dialog, and waits to be seen.
  expect(now()).toEqual({ screen: 'R3', isWhole: false, someLost: true });
  expect(fake.calls).not.toContain('settle');
  session.setShown(true);
  session.setShown(false);
  expect(fake.calls).toContain('settle');
  expect(over).toHaveBeenCalledOnce();
});

it('says "restored" after a pause only once the backup and the old stores are through', async () => {
  const fake = fakeKeys(
    [{ kind: 'paused' }],
    ['paused', 'restored'],
    [new Error('no connection'), 'some_lost'],
  );
  const { session, now } = start(fake);
  session.submit('a key');
  await settled();
  expect(now()).toMatchObject({ screen: 'R2', isPaused: true });
  session.tryAgain();
  expect(now()).toMatchObject({ screen: 'R2', isPaused: false });
  await settled();
  expect(now()).toMatchObject({ screen: 'R2', isPaused: true });
  // By itself: the backup arrives, the rescue does not.
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fake.calls.at(-1)).toBe('rescue');
  expect(now()).toMatchObject({ screen: 'R2', isPaused: true });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(now()).toEqual({ screen: 'R3', isWhole: true, someLost: true });
  const { length } = fake.calls;
  await vi.advanceTimersByTimeAsync(90_000);
  expect(fake.calls).toHaveLength(length);
});

it('goes on after the page was closed, and asks for the key if that does not help', async () => {
  const works = start(fakeKeys([], ['restored']), null);
  expect(works.now()).toMatchObject({ screen: 'R2' });
  await settled();
  expect(works.now()).toMatchObject({ screen: 'R3' });

  const stuck = start(fakeKeys([RESTORED], ['paused']), null);
  await settled();
  stuck.session.tryAgain();
  expect(stuck.now()).toEqual(ENTER_KEY);
  stuck.session.submit('a key');
  await settled();
  expect(stuck.now()).toMatchObject({ screen: 'R3' });
});

it('ends on R1 with the dialog, also if the answer comes later', async () => {
  const closed = start(fakeKeys([]));
  closed.session.setShown(false);
  expect(closed.over).toHaveBeenCalledOnce();

  const checking = start(fakeKeys([problem('wrong_key')]));
  checking.session.submit('a key');
  checking.session.setShown(false);
  expect(checking.over).not.toHaveBeenCalled();
  await settled();
  expect(checking.over).toHaveBeenCalledOnce();
});

it('stops asking when the client has closed', async () => {
  const fake = fakeKeys([{ kind: 'paused' }], ['paused']);
  const { session } = start(fake);
  session.submit('a key');
  await settled();
  session.stop();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(fake.calls).toEqual(['restore']);
});

it('stays paused until a number shows that it gets on', () => {
  const paused = { screen: 'R2', percent: 40, isPaused: true } as const;
  expect(restoreFlow(paused, { type: 'progress', percent: null })).toBe(paused);
  expect(restoreFlow(paused, { type: 'progress', percent: 50 })).toEqual({
    screen: 'R2',
    percent: 50,
    isPaused: false,
  });
});
