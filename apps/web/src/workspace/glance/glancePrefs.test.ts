import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS, type StorageLike, WorkspaceStorage } from '../state/storage';
import { defaultGlanceStore, type GlancePersistedStore, type GlancePrefs } from './glanceStore';
import { buildCloudMemoryPayload, mergeCloudMemoryIntoStore } from './glanceSync';

const NOW = 1_750_000_000_000;

const memoryBackend = (): StorageLike & { full: boolean } => {
  const map = new Map<string, string>();
  return {
    full: false,
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) {
      if (this.full) throw new Error('QuotaExceededError');
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
};

const chosen = (
  prefs: Partial<GlancePrefs>,
  at: number | null,
  base: GlancePersistedStore = defaultGlanceStore(),
): GlancePersistedStore => ({
  ...base,
  prefs: { ...base.prefs, ...prefs },
  prefsAt: {
    ...base.prefsAt,
    ...(at === null ? {} : Object.fromEntries(Object.keys(prefs).map((key) => [key, at]))),
  },
});

const sent = (store: GlancePersistedStore): Record<string, unknown> => {
  const built = buildCloudMemoryPayload(store, NOW);
  if (!built.ok) throw new Error(built.error);
  return JSON.parse(JSON.stringify(built.payload)) as Record<string, unknown>;
};

describe('Glance preferences in the cloud copy', () => {
  it('reach another device', () => {
    const remote = sent(
      chosen({ modelMode: 'deep', webSearch: 'off', quietEnabled: true, handsFree: true }, NOW),
    );
    const { prefs } = mergeCloudMemoryIntoStore(defaultGlanceStore(), remote, NOW);
    expect(prefs).toMatchObject({
      modelMode: 'deep',
      webSearch: 'off',
      quietEnabled: true,
      handsFree: true,
    });
  });

  it('are settled one by one, and the newest change wins', () => {
    const local = chosen({ webSearch: 'on' }, NOW, chosen({ modelMode: 'deep' }, NOW - 500));
    const remote = chosen({ webSearch: 'off' }, NOW - 900, chosen({ modelMode: 'fast' }, NOW));
    const { prefs } = mergeCloudMemoryIntoStore(local, sent(remote), NOW);
    expect(prefs).toMatchObject({ webSearch: 'on', modelMode: 'fast' });
  });

  it('treat a copy without times as the oldest', () => {
    const old = { v: 4, prefs: { modelMode: 'fast', webSearch: 'off' } };
    const local = chosen({ modelMode: 'deep' }, NOW - 5_000);
    const { prefs } = mergeCloudMemoryIntoStore(local, old, NOW);
    expect(prefs.modelMode).toBe('deep');
    // Never chosen here, so the old choice is better than a default.
    expect(prefs.webSearch).toBe('off');
  });

  it('are never replaced by a default from another device', () => {
    const local = chosen({ modelMode: 'deep' }, null);
    expect(mergeCloudMemoryIntoStore(local, sent(defaultGlanceStore()), NOW).prefs.modelMode).toBe(
      'deep',
    );
  });

  it('leave out what belongs to one device', () => {
    const remote = sent(chosen({ wakeWord: true, expanded: true, syncEnabled: false }, NOW));
    const { prefs } = mergeCloudMemoryIntoStore(defaultGlanceStore(), remote, NOW);
    expect(prefs).toMatchObject({ wakeWord: false, expanded: false, syncEnabled: true });
  });

  it('ignore times that are damaged or in the future', () => {
    const remote = {
      v: 4,
      prefs: { modelMode: 'fast', webSearch: 'off' },
      prefsAt: { modelMode: NOW * 9, webSearch: 'soon', nonsense: 3 },
    };
    const local = chosen({ modelMode: 'deep', webSearch: 'on' }, NOW - 1);
    const merged = mergeCloudMemoryIntoStore(local, remote, NOW);
    expect(merged.prefs).toMatchObject({ modelMode: 'fast', webSearch: 'on' });
    expect(merged.prefsAt.modelMode).toBe(NOW);
  });
});

describe('Glance preferences on this device', () => {
  const backend = { current: memoryBackend() };
  beforeEach(() => {
    backend.current = memoryBackend();
    vi.resetModules();
    vi.doMock('../state/storage', async (original) => ({
      ...(await original<typeof import('../state/storage')>()),
      workspaceStorage: new WorkspaceStorage(backend.current),
    }));
  });
  afterEach(() => {
    vi.doUnmock('../state/storage');
  });

  it('notes the time of what changed, and nothing else', async () => {
    const { stampPrefs } = await import('./glancePrefs');
    const before = defaultGlanceStore();
    const after = { ...before, prefs: { ...before.prefs, webSearch: 'on' as const } };
    expect(stampPrefs(before, after, NOW).prefsAt).toEqual({ webSearch: NOW });
    expect(stampPrefs(before, { ...before, notes: [] }, NOW).prefsAt).toEqual({});
  });

  it('chosen before sign-in are still there after it, and survive sign-out and sign-in', async () => {
    const { workspaceStorage } = await import('../state/storage');
    const { saveGlanceStore } = await import('./glanceStore');
    const { loadGlanceWithPrefs } = await import('./glancePrefs');
    workspaceStorage.selectAccount('a1');
    saveGlanceStore(chosen({ persona: 'crisp', webSearch: 'on' }, NOW - 9_000));
    workspaceStorage.selectAccount(null);
    saveGlanceStore(chosen({ webSearch: 'off' }, NOW));
    workspaceStorage.selectAccount('a1');
    expect(loadGlanceWithPrefs().prefs).toMatchObject({ persona: 'crisp', webSearch: 'off' });
    // A guest never gets to see what the account chose.
    workspaceStorage.selectAccount(null);
    expect(loadGlanceWithPrefs().prefs.persona).toBe('warm');
  });

  it('a failed write is reported', async () => {
    const { saveGlanceStore } = await import('./glanceStore');
    expect(saveGlanceStore(defaultGlanceStore())).toBe(true);
    backend.current.full = true;
    expect(saveGlanceStore(defaultGlanceStore())).toBe(false);
    expect(backend.current.getItem(STORAGE_KEYS.glance)).not.toBeNull();
  });
});
