import type { KeyDraft, PathResult, RealState } from '@dayflow/messenger';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppKeys } from './clientHolder';
import { createKeySession, problemWith } from './keySession';
import { keyFile, keyGroups, spelled } from './recoveryKeyText';

const KEY = 'EsT7 k2Pq 9aBc dW4x EsT7 k2Pq 9aBc dW4x EsT7 k2Pq 9aBc dW4x';
const NEXT = KEY.replaceAll('9aBc', '8zZz');
const compact = (text: string) => text.replace(/\s/g, '');
const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };
const DONE: PathResult = { kind: 'done', variant: 'setup', rescue: 'nothing_to_do' };

const draftOf = (text: string): KeyDraft => ({
  text,
  prepared: { kind: 'prepared_key' },
  confirms: (typed) => compact(typed) === compact(text).slice(-8),
});

/** Results and states in this order; the last repeats. */
const fakeKeys = (results: readonly PathResult[], states: readonly RealState[] = []) => {
  const paths: string[] = [];
  let [made, looks, settled] = [0, 0, 0];
  const at = <T>(list: readonly T[], index: number): T => {
    const value = list[Math.min(index, list.length - 1)];
    if (value === undefined) throw new Error('nothing prepared');
    return value;
  };
  const keys: AppKeys = {
    inspect: async () => {
      looks += 1;
      return at(states, looks - 1);
    },
    prepare: async () => {
      made += 1;
      return draftOf(made === 1 ? KEY : NEXT);
    },
    run: async ({ kind }) => {
      paths.push(kind);
      return at(results, paths.length - 1);
    },
    settleKeptStores: async () => {
      settled += 1;
    },
    hasKeptStore: { getSnapshot: () => false, subscribe: () => () => undefined },
  };
  return { keys, paths, settled: () => settled };
};
const start = async (fake: ReturnType<typeof fakeKeys>) => {
  const session = createKeySession(fake.keys, { kind: 'setup' }, null);
  await vi.waitFor(() => expect(session.text.getSnapshot()).toBe(KEY));
  return session;
};

let guards = 0;
beforeEach(() => {
  guards = 0;
  vi.stubGlobal('window', {
    addEventListener: () => {
      guards += 1;
    },
    removeEventListener: () => {
      guards -= 1;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('names what is wrong with the last two groups', () => {
  const draft = draftOf(KEY);
  expect(problemWith(draft, '9aBc dW4x')).toBeNull();
  expect(problemWith(draft, ' 9aBcdW4x ')).toBeNull();
  expect(problemWith(draft, '9abc dw4x')).toBe('capitals');
  expect(problemWith(draft, '9aBc dW4y')).toBe('wrong');
  expect(problemWith(draft, 'dW4x')).toBe('length');
  expect(problemWith(draft, KEY)).toBe('length');
});

it('starts the work only after the right confirmation, and then forgets the key', async () => {
  const fake = fakeKeys([DONE]);
  const session = await start(fake);
  session.send({ type: 'saved' });
  expect(session.confirm('9aBc dW4y')).toBe('wrong');
  expect(fake.paths).toEqual([]);

  expect(session.confirm('9aBc dW4x')).toBeNull();
  expect(guards).toBe(1);
  await vi.waitFor(() => expect(session.state.getSnapshot().screen).toBe('K4'));
  expect(guards).toBe(0);
  expect(session.text.getSnapshot()).toBeNull();
  expect(fake.settled()).toBe(0);
  session.send({ type: 'done' });
  expect(fake.settled()).toBe(1);
});

it('finishes an interrupted setup with the same key, and says "done" only after the test', async () => {
  const complete: RealState = { kind: 'complete', thisDevice: 'ready', marks: MARKS };
  const fake = fakeKeys([{ kind: 'uncertain' }, DONE], [complete]);
  const session = await start(fake);
  session.send({ type: 'saved' });
  session.confirm('9aBc dW4x');
  await vi.waitFor(() => expect(session.state.getSnapshot().screen).toBe('K4'));
  expect(fake.paths).toEqual(['setup', 'finish']);
});

it('shows a new key when nothing had changed, never the earlier one', async () => {
  const fake = fakeKeys([{ kind: 'uncertain' }], [{ kind: 'no_keys' }]);
  const session = await start(fake);
  session.send({ type: 'saved' });
  session.confirm('9aBc dW4x');
  await vi.waitFor(() => expect(session.text.getSnapshot()).toBe(NEXT));
  expect(session.state.getSnapshot()).toMatchObject({ screen: 'K1', notice: 'setup_unfinished' });
});

it('keeps the key when it is shown again or stopping is reconsidered', async () => {
  const session = await start(fakeKeys([DONE]));
  for (const type of ['saved', 'show_again', 'close', 'keep_going'] as const) {
    session.send({ type });
  }
  expect(session.state.getSnapshot().screen).toBe('K1');
  expect(session.text.getSnapshot()).toBe(KEY);
  session.send({ type: 'close' });
  session.send({ type: 'stop' });
  expect(session.text.getSnapshot()).toBeNull();
});

it('asks again and tells when there is an answer', async () => {
  const fake = fakeKeys([{ kind: 'uncertain' }, DONE], [{ kind: 'no_answer' }]);
  const session = await start(fake);
  session.send({ type: 'saved' });
  session.confirm('9aBc dW4x');
  await vi.waitFor(() => expect(session.state.getSnapshot().screen).toBe('U1'));
  await session.checkAgain();
  expect(session.state.getSnapshot()).toMatchObject({ screen: 'U1', isStillUnclear: true });
});

it('writes the key as the screen, the reader and the file need it', () => {
  expect(keyGroups(KEY)).toHaveLength(12);
  expect(keyGroups(KEY)[0]).toBe('EsT7');
  expect(spelled('EsT7')).toBe('capital E, small s, capital T, 7');
  expect(keyFile(KEY)).toBe(
    [
      'DayFlow message recovery key',
      '',
      KEY,
      '',
      'This key opens your DayFlow messages on a new device.',
      'Keep it private. DayFlow will never ask you for it.',
      'Without this key and without a device that has your',
      'messages, nobody can get them back.',
      '',
    ].join('\n'),
  );
});
