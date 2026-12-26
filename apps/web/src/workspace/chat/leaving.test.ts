import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mayForgetKeys, noteUnsavedKeys } from './leaving';

const ask = vi.fn<(question: string) => boolean>();

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  vi.stubGlobal('window', { confirm: ask });
  ask.mockReset().mockReturnValue(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('signing out', () => {
  it('asks only the person whose keys would be lost', () => {
    expect(mayForgetKeys('ann')).toBe(true);
    noteUnsavedKeys('ann', true);
    expect(mayForgetKeys(null)).toBe(true);
    expect(mayForgetKeys('ben')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(mayForgetKeys('ann')).toBe(false);
    ask.mockReturnValue(true);
    expect(mayForgetKeys('ann')).toBe(true);
    noteUnsavedKeys('ann', false);
    ask.mockClear();
    expect(mayForgetKeys('ann')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
