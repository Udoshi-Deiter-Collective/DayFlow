import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYBOARD_PREFS,
  loadKeyboardPrefs,
  parseKeyboardPrefs,
  saveKeyboardPrefs,
} from './keyboardPrefs';
import { STORAGE_KEYS, type StorageLike, WorkspaceStorage } from './storage';

function memory(): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('keyboardPrefs (WCAG 2.1.4)', () => {
  it('defaults to single-key shortcuts on', () => {
    const store = new WorkspaceStorage(memory());
    expect(loadKeyboardPrefs(store)).toEqual({ singleKeyShortcuts: true });
    expect(DEFAULT_KEYBOARD_PREFS.singleKeyShortcuts).toBe(true);
  });

  it('persists the choice under STORAGE_KEYS.keyboard, device-wide (not per account)', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    store.selectAccount('usr_1');
    expect(saveKeyboardPrefs({ singleKeyShortcuts: false }, store)).toBe(true);
    expect(backend.map.get(STORAGE_KEYS.keyboard)).toBe('{"singleKeyShortcuts":false}');
    expect(loadKeyboardPrefs(store)).toEqual({ singleKeyShortcuts: false });
    store.selectAccount(null);
    expect(loadKeyboardPrefs(store)).toEqual({ singleKeyShortcuts: false });
  });

  it('falls back to the default on malformed or foreign stored values', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    for (const raw of ['{not json', 'null', '[]', '"off"', '{"singleKeyShortcuts":"no"}']) {
      backend.map.set(STORAGE_KEYS.keyboard, raw);
      expect(loadKeyboardPrefs(store)).toEqual(DEFAULT_KEYBOARD_PREFS);
    }
    expect(parseKeyboardPrefs({ singleKeyShortcuts: false, extra: 1 })).toEqual({
      singleKeyShortcuts: false,
    });
  });
});
