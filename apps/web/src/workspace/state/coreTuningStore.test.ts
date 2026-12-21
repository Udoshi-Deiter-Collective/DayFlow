import {
  BUILT_IN_PRESETS,
  type TuningLedgerEntry as CoreTuningLedgerEntry,
  type TuningProfile,
} from '@dayflow/core';
import { describe, expect, it, vi } from 'vitest';
import {
  CORE_TUNING_KEY,
  type CoreTuningStoreDeps,
  createCoreTuningStore,
  IMPORT_CODE_REASON,
  IMPORT_REASON,
  REBUILT_REASON,
  scopedTuningStorage,
  type TuningDb,
} from './coreTuningStore';
import type { StorageLike } from './storage';
import { CORE_BASE_PROFILE } from './tuningBridge';
import { defaultTuning, encodeTuningCode, normalizeTuning } from './tuningCodec';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const makeDeps = (over: Partial<CoreTuningStoreDeps> = {}): CoreTuningStoreDeps => {
  let t = Date.UTC(2026, 11, 20, 12);
  let n = 0;
  return {
    storage: new MemoryStorage(),
    legacy: normalizeTuning({ preset: 'focus', depth: 'orient', dropCap: 3, halfLife: 108 }),
    now: () => {
      t += 1000;
      return t;
    },
    ulid: () => `id-${String(++n).padStart(4, '0')}`,
    ...over,
  };
};

const fakeDb = (over: Partial<TuningDb> = {}): TuningDb & { entries: CoreTuningLedgerEntry[] } => {
  const entries: CoreTuningLedgerEntry[] = [];
  return {
    entries,
    readTuningProfile: vi.fn(async () => null),
    writeTuningProfile: vi.fn(async () => undefined),
    appendTuningLedger: vi.fn(async (e: CoreTuningLedgerEntry) => {
      entries.push(e);
    }),
    readTuningLedger: vi.fn(async () => [...entries].reverse()),
    ...over,
  };
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const setLens = (p: TuningProfile): TuningProfile => ({
  ...p,
  attention: { ...p.attention, horizonLens: 'intraday' },
});

describe('createCoreTuningStore: first boot', () => {
  it('imports the 5.1 tuning once with a ledger entry, and mirrors it', () => {
    const deps = makeDeps();
    const store = createCoreTuningStore(deps);
    const profile = store.getProfile();
    expect(profile.activePreset).toBe('focus');
    expect(profile.salienceOffsets).toEqual(BUILT_IN_PRESETS.focus);
    expect(profile.attention.bandwidth).toBe('orient_30s');
    expect(profile.intake.dropCap).toBe(3);
    expect(store.getLedger()).toHaveLength(1);
    expect(store.getLedger()[0]?.reason).toBe(IMPORT_REASON);
    expect(store.getLedger()[0]?.diffs.length).toBeGreaterThan(0);
    expect((deps.storage as MemoryStorage).map.has(CORE_TUNING_KEY)).toBe(true);

    const again = createCoreTuningStore({ ...deps, legacy: defaultTuning() });
    expect(again.getLedger().filter((e) => e.reason === IMPORT_REASON)).toHaveLength(1);
    // The mirror wins over the 5.1 copy on the second boot: nothing is re-imported or lost.
    expect(again.getProfile().activePreset).toBe('focus');
    expect(again.getProfile().intake.dropCap).toBe(3);
  });

  it('writes no import entry for a first-time user', () => {
    const store = createCoreTuningStore(makeDeps({ legacy: defaultTuning(), hasLegacy: false }));
    expect(store.getLedger()).toHaveLength(0);
    expect(store.getProfile().activePreset).toBe('orient');
  });

  it('rebuilds from the 5.1 tuning with a ledger note when the mirror is unreadable', () => {
    const storage = new MemoryStorage();
    storage.map.set(CORE_TUNING_KEY, '{"profile": 42');
    const store = createCoreTuningStore(makeDeps({ storage }));
    expect(store.getLedger()[0]?.reason).toBe(REBUILT_REASON);
    expect(store.getProfile().activePreset).toBe('focus');

    storage.map.set(CORE_TUNING_KEY, JSON.stringify({ profile: { salienceOffsets: 'x' } }));
    const store2 = createCoreTuningStore(makeDeps({ storage }));
    expect(store2.getLedger()[0]?.reason).toBe(REBUILT_REASON);
  });

  it('validates a tampered mirror like a pasted code (T-05-18-02)', () => {
    const storage = new MemoryStorage();
    const tampered = {
      ...CORE_BASE_PROFILE,
      salienceOffsets: { ...CORE_BASE_PROFILE.salienceOffsets, wD: 5 },
      intake: {
        ...CORE_BASE_PROFILE.intake,
        halfLifeHours: 100000,
        intentionalGate: {
          ...CORE_BASE_PROFILE.intake.intentionalGate,
          gatedSourceIds: ['desk:world', 7, 'x'.repeat(500)],
        },
      },
      attention: { ...CORE_BASE_PROFILE.attention, privacyCurtainActive: true },
      lockedKnobs: ['dropCap', 'nonsense'],
      schedule: [
        { id: 'w', label: 'Morning', startHourLocal: 6, endHourLocal: 9, presetId: 'focus' },
        { id: 'bad', label: 'x', startHourLocal: 30, endHourLocal: 9, presetId: 'focus' },
      ],
      disclosureLevel: 'L9',
    };
    storage.map.set(
      CORE_TUNING_KEY,
      JSON.stringify({
        profile: tampered,
        ledger: [
          { id: 'a', createdAt: 'x', actor: 'user', reason: 'ok', diffs: [] },
          { id: 'b', createdAt: 'x', actor: 'hacker', reason: 'no', diffs: [] },
          'junk',
        ],
      }),
    );
    const store = createCoreTuningStore(makeDeps({ storage }));
    const p = store.getProfile();
    expect(p.salienceOffsets.wD).toBe(0.08);
    expect(p.intake.halfLifeHours).toBe(168);
    expect(p.intake.intentionalGate.gatedSourceIds).toEqual(['desk:world']);
    expect(p.attention.privacyCurtainActive).toBe(true);
    expect(p.lockedKnobs).toEqual(['dropCap']);
    expect(p.schedule.map((w) => w.id)).toEqual(['w']);
    expect(p.disclosureLevel).toBe('L1');
    expect(store.getLedger().map((e) => e.id)).toEqual(['a']);
  });
});

describe('createCoreTuningStore: changes', () => {
  it('update returns a new profile, appends one ledger entry and notifies once', () => {
    const store = createCoreTuningStore(makeDeps());
    const before = store.getProfile();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    expect(store.update(setLens, 'Time lens: today vs past week')).toBe(true);
    const after = store.getProfile();
    expect(after).not.toBe(before);
    expect(before.attention.horizonLens).toBe('baseline_30d');
    expect(after.attention.horizonLens).toBe('intraday');
    expect(fn).toHaveBeenCalledTimes(1);
    const entry = store.getLedger()[0];
    expect(entry?.reason).toBe('Time lens: today vs past week');
    expect(entry?.actor).toBe('user');
    expect(entry?.diffs).toEqual([
      { path: 'attention.horizonLens', before: 'baseline_30d', after: 'intraday' },
    ]);
    expect(after.updatedAt).toBe(entry?.createdAt);
    off();
    store.update((p) => ({ ...p, intake: { ...p.intake, dropCap: 10 } }), 'cap', 'preset');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.getLedger()[0]?.actor).toBe('preset');
  });

  it('a no-op update writes nothing', () => {
    const store = createCoreTuningStore(makeDeps());
    const fn = vi.fn();
    store.subscribe(fn);
    const n = store.getLedger().length;
    expect(store.update((p) => ({ ...p }), 'nothing')).toBe(false);
    expect(store.getLedger()).toHaveLength(n);
    expect(fn).not.toHaveBeenCalled();
  });

  it('clips reasons to 140 characters', () => {
    const store = createCoreTuningStore(makeDeps());
    store.update(setLens, 'x'.repeat(400));
    expect(store.getLedger()[0]?.reason.length).toBe(140);
  });

  it('rollback restores the earlier value with an entry naming the reverted one', () => {
    const store = createCoreTuningStore(makeDeps());
    store.update(setLens, 'Time lens: today vs past week');
    const target = store.getLedger()[0];
    if (!target) throw new Error('no entry');
    expect(store.rollback(target.id)).toBe(true);
    expect(store.getProfile().attention.horizonLens).toBe('baseline_30d');
    const undo = store.getLedger()[0];
    expect(undo?.revertedByEntryId).toBe(target.id);
    expect(undo?.reason).toBe('Undid: Time lens: today vs past week');
    // The reverted entry itself is untouched (append-only).
    expect(store.getLedger()[1]).toBe(target);
    // Rolling back again changes nothing.
    expect(store.rollback(target.id)).toBe(false);
    expect(store.rollback('missing')).toBe(false);
  });

  it('importCode applies core and legacy codes and rejects garbage without changes', () => {
    const store = createCoreTuningStore(makeDeps({ legacy: defaultTuning() }));
    const exported = (() => {
      const other = createCoreTuningStore(makeDeps({ storage: new MemoryStorage() }));
      other.update(setLens, 'lens');
      return other.exportCode();
    })();
    expect(exported.startsWith('DF-TUNE-v1:{')).toBe(true);
    expect(store.importCode(exported)).toBe(true);
    expect(store.getLedger()[0]?.reason).toBe(IMPORT_CODE_REASON);
    expect(store.getProfile().attention.horizonLens).toBe('intraday');
    expect(store.getProfile().activePreset).toBe('focus');

    const legacy = encodeTuningCode(normalizeTuning({ preset: 'essential', essentialOnly: true }));
    expect(store.importCode(legacy)).toBe(true);
    expect(store.getProfile().activePreset).toBe('essential');
    expect(store.getProfile().attention.essentialOnlyActive).toBe(true);

    const snapshot = store.getProfile();
    const n = store.getLedger().length;
    expect(store.importCode('nope')).toBe(false);
    expect(store.importCode(`DF-TUNE-v1:${'{'.repeat(5000)}`)).toBe(false);
    expect(store.getProfile()).toBe(snapshot);
    expect(store.getLedger()).toHaveLength(n);
  });

  it('exportCode writes the core format without faucets or curtain', () => {
    const store = createCoreTuningStore(makeDeps());
    store.update(
      (p) => ({
        ...p,
        intake: {
          ...p.intake,
          intentionalGate: { ...p.intake.intentionalGate, gatedSourceIds: ['desk:world'] },
        },
        attention: { ...p.attention, privacyCurtainActive: true },
      }),
      'faucet',
    );
    const code = store.exportCode();
    expect(code.startsWith('DF-TUNE-v1:{')).toBe(true);
    expect(code).not.toContain('desk:world');
    expect(code).not.toContain('privacyCurtain');
  });
});

describe('createCoreTuningStore: persistence', () => {
  it('writes the mirror before the store and keeps a change when the store fails', async () => {
    const order: string[] = [];
    const storage = new MemoryStorage();
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (k, v) => {
      order.push('mirror');
      setItem(k, v);
    };
    const onPersistError = vi.fn();
    const store = createCoreTuningStore(makeDeps({ storage, onPersistError }));
    const db = fakeDb({
      writeTuningProfile: vi.fn(async () => {
        order.push('db');
        throw new Error('disk full');
      }),
    });
    await store.attachDb(db);
    order.length = 0;
    store.update(setLens, 'lens');
    await flush();
    expect(order).toEqual(['mirror', 'db']);
    expect(onPersistError).toHaveBeenCalled();
    expect(store.getProfile().attention.horizonLens).toBe('intraday');
    const reloaded = createCoreTuningStore(makeDeps({ storage }));
    expect(reloaded.getProfile().attention.horizonLens).toBe('intraday');
  });

  it('a failing localStorage never loses the in-memory change', () => {
    const storage = new MemoryStorage();
    const onPersistError = vi.fn();
    const store = createCoreTuningStore(makeDeps({ storage, onPersistError }));
    storage.failWrites = true;
    expect(store.update(setLens, 'lens')).toBe(true);
    expect(store.getProfile().attention.horizonLens).toBe('intraday');
    expect(onPersistError).toHaveBeenCalled();
  });

  it('attachDb writes the profile and flushes queued entries once, oldest first', async () => {
    const store = createCoreTuningStore(makeDeps());
    store.update(setLens, 'lens');
    const db = fakeDb();
    await store.attachDb(db);
    expect(db.writeTuningProfile).toHaveBeenCalledWith(store.getProfile());
    expect(db.entries.map((e) => e.reason)).toEqual([IMPORT_REASON, 'lens']);

    store.update((p) => ({ ...p, intake: { ...p.intake, dropCap: 'all' } }), 'Show every item');
    await flush();
    expect(db.entries.map((e) => e.reason)).toEqual([IMPORT_REASON, 'lens', 'Show every item']);

    // Attaching again skips entries the store already holds.
    await store.attachDb(db);
    expect(db.entries).toHaveLength(3);
  });

  it('attachDb reports a failing store without throwing', async () => {
    const onPersistError = vi.fn();
    const store = createCoreTuningStore(makeDeps({ onPersistError }));
    const db = fakeDb({
      readTuningLedger: vi.fn(async () => {
        throw new Error('locked');
      }),
    });
    await expect(store.attachDb(db)).resolves.toBeUndefined();
    expect(onPersistError).toHaveBeenCalled();
  });
});

describe('scopedTuningStorage', () => {
  it('throws on a refused write so the store can report it', () => {
    const map = new Map<string, string>();
    const adapter = scopedTuningStorage({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        if (k === 'refuse') return false;
        map.set(k, v);
        return true;
      },
      removeItem: (k) => map.delete(k),
    });
    adapter.setItem('a', '1');
    expect(adapter.getItem('a')).toBe('1');
    expect(() => adapter.setItem('refuse', '1')).toThrow();
    adapter.removeItem('a');
    expect(adapter.getItem('a')).toBeNull();
  });
});
