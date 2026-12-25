import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDraftKeeper } from './draftKeeper';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('writes the last text, one after another, and at once when asked to', async () => {
  const written: string[] = [];
  const keeper = createDraftKeeper(
    {
      draft: async () => 'before',
      setDraft: async (roomId, text) => {
        await Promise.resolve();
        written.push(`${roomId} ${text}`);
      },
    },
    'r',
  );
  expect(await keeper.load()).toBe('before');
  keeper.set('a');
  keeper.set('ab');
  await vi.advanceTimersByTimeAsync(300);
  expect(written).toEqual(['r ab']);
  keeper.set('abc');
  await keeper.flush();
  await keeper.flush();
  await vi.advanceTimersByTimeAsync(1000);
  expect(written).toEqual(['r ab', 'r abc']);
});

it('goes on after a refusal', async () => {
  const written: string[] = [];
  const keeper = createDraftKeeper(
    {
      draft: async () => Promise.reject(new Error('no')),
      setDraft: async (_roomId, text) => {
        if (text === 'a') throw new Error('no');
        written.push(text);
      },
    },
    'r',
  );
  expect(await keeper.load()).toBe('');
  keeper.set('a');
  await keeper.flush();
  keeper.set('b');
  await keeper.flush();
  expect(written).toEqual(['b']);
});
