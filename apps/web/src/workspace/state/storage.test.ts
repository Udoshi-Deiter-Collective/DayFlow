import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS, type StorageLike, WorkspaceStorage } from './storage';

function memoryStorage(): StorageLike & { readonly map: Map<string, string> } {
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

describe('WorkspaceStorage', () => {
  it('matches Alpha key scoping byte-for-byte', () => {
    const backend = memoryStorage();
    const store = new WorkspaceStorage(backend);

    expect(store.key(STORAGE_KEYS.board)).toBe('df-alpha-v1');
    expect(store.selectAccount('usr_42')).toBe(true);
    expect(store.selectAccount('usr_42')).toBe(false);
    expect(store.key(STORAGE_KEYS.board)).toBe('df-alpha-v1:usr_42');
    expect(store.key(STORAGE_KEYS.account, 'usr_99')).toBe('df_alpha_account_v1:usr_99');
  });

  it('persists scoped and unscoped JSON safely and notifies subscribers', () => {
    const backend = memoryStorage();
    const store = new WorkspaceStorage(backend);
    const events: Array<{ key: string | null; accountId: string | null }> = [];
    const unsubscribe = store.subscribe((ev) => events.push(ev));

    store.selectAccount('acct-1');
    store.setJson(STORAGE_KEYS.tuning, { privacy: true });
    store.setItem(STORAGE_KEYS.liveAccount, 'acct-1', { scoped: false });

    expect(backend.map.get('df_alpha_tuning_v1:acct-1')).toBe('{"privacy":true}');
    expect(backend.map.get('df_alpha_live_account')).toBe('acct-1');
    expect(store.getJson(STORAGE_KEYS.tuning, { privacy: false })).toEqual({ privacy: true });
    expect(events.length).toBe(3);

    unsubscribe();
    store.removeItem(STORAGE_KEYS.tuning);
    expect(store.getItem(STORAGE_KEYS.tuning)).toBeNull();
    expect(events.length).toBe(3);
  });

  it('degrades gracefully when storage throws (private mode)', () => {
    const throwingBackend: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const store = new WorkspaceStorage(throwingBackend);

    expect(store.setItem(STORAGE_KEYS.board, 'x')).toBe(false);
    expect(store.getJson(STORAGE_KEYS.board, { fallback: true })).toEqual({ fallback: true });
    expect(store.removeItem(STORAGE_KEYS.board)).toBe(false);
  });
});
