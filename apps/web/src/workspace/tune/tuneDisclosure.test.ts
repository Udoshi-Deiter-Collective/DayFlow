import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS, type StorageLike, WorkspaceStorage } from '../state/storage';
import {
  DEFAULT_TUNE_DISCLOSURE,
  loadTuneDisclosure,
  migrateTuneDisclosure,
  parseTuneDisclosure,
  saveTuneDisclosure,
  TUNE_DISCLOSURE_KEY,
} from './tuneDisclosure';

interface SpyStorage extends StorageLike {
  readonly map: Map<string, string>;
  readonly writes: string[];
}

function memory(): SpyStorage {
  const map = new Map<string, string>();
  const writes: string[] = [];
  return {
    map,
    writes,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      writes.push(k);
      map.set(k, v);
    },
    removeItem: (k) => {
      writes.push(k);
      map.delete(k);
    },
  };
}

describe('tuneDisclosure (Phase 4 D-11: the Simple/Advanced switch is a UI preference)', () => {
  it('defaults to Simple', () => {
    expect(DEFAULT_TUNE_DISCLOSURE).toBe('simple');
    expect(loadTuneDisclosure(undefined, new WorkspaceStorage(memory()))).toBe('simple');
  });

  it('persists Advanced under df_tune_disclosure_v1 for the whole device', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    expect(TUNE_DISCLOSURE_KEY).toBe('df_tune_disclosure_v1');
    expect(saveTuneDisclosure('advanced', store)).toBe(true);
    expect(backend.map.get(TUNE_DISCLOSURE_KEY)).toBe('"advanced"');
    expect(loadTuneDisclosure(undefined, store)).toBe('advanced');
    store.selectAccount('someone@example.com');
    expect(loadTuneDisclosure(undefined, store)).toBe('advanced');
  });

  it('writes only its own key: never the tuning profile, the 5.1 tuning or any ledger', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    saveTuneDisclosure('advanced', store);
    saveTuneDisclosure('simple', store);
    saveTuneDisclosure('advanced', store);
    expect(backend.writes).toEqual([TUNE_DISCLOSURE_KEY, TUNE_DISCLOSURE_KEY, TUNE_DISCLOSURE_KEY]);
    expect(backend.map.has(STORAGE_KEYS.tuning)).toBe(false);
    expect(backend.map.has('df_tuning_core_v1')).toBe(false);
  });

  it('reads the legacy tuning.uiMode once, when the new key is absent', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    expect(loadTuneDisclosure('advanced', store)).toBe('advanced');
    expect(migrateTuneDisclosure('advanced', store)).toBe('advanced');
    expect(backend.map.get(TUNE_DISCLOSURE_KEY)).toBe('"advanced"');
    // Once migrated, the stored choice wins over whatever the legacy field says later.
    expect(loadTuneDisclosure('simple', store)).toBe('advanced');
    expect(migrateTuneDisclosure('simple', store)).toBe('advanced');
    expect(backend.writes).toEqual([TUNE_DISCLOSURE_KEY]);
  });

  it('accepts only "simple" or "advanced" from storage (T-05-24-02)', () => {
    for (const raw of ['studio', '', 42, null, undefined, {}, ['advanced'], 'ADVANCED']) {
      expect(parseTuneDisclosure(raw)).toBeNull();
    }
    expect(parseTuneDisclosure('advanced')).toBe('advanced');
    expect(parseTuneDisclosure('simple')).toBe('simple');
    const backend = memory();
    backend.map.set(TUNE_DISCLOSURE_KEY, '{not json');
    expect(loadTuneDisclosure(undefined, new WorkspaceStorage(backend))).toBe('simple');
    backend.map.set(TUNE_DISCLOSURE_KEY, '"expert"');
    expect(loadTuneDisclosure('advanced', new WorkspaceStorage(backend))).toBe('advanced');
  });

  it('reports a refused write', () => {
    const refusing: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    expect(saveTuneDisclosure('advanced', new WorkspaceStorage(refusing))).toBe(false);
  });
});
