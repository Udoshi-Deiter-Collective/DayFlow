import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeLocks } from '../fakes.test-support.js';
import { takeOwnership } from './owner-lock.js';

afterEach(() => vi.unstubAllGlobals());

describe('takeOwnership', () => {
  it('gives the client to one tab, and tells the others when it is free', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    const first = await takeOwnership('ann');
    const [second, third] = [await takeOwnership('ann'), await takeOwnership('ann')];
    if (first.kind !== 'owner') throw new Error('not the owner');
    if (second.kind !== 'other_tab' || third.kind !== 'other_tab') throw new Error('two owners');

    let free = false;
    void second.whenFree.then(() => {
      free = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(free).toBe(false);
    await first.release();
    await Promise.all([second.whenFree, third.whenFree]);
    expect((await takeOwnership('ann')).kind).toBe('owner');
  });

  it('keeps accounts apart', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    expect((await takeOwnership('ann')).kind).toBe('owner');
    expect((await takeOwnership('ben')).kind).toBe('owner');
  });

  it('is unsupported without Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    expect(await takeOwnership('ann')).toEqual({ kind: 'unsupported' });
  });
});
