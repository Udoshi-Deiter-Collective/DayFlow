import { describe, expect, it } from 'vitest';
import { type StorageLike, WorkspaceStorage } from './storage';
import {
  DEFAULT_STAGE_VIEW,
  loadStageView,
  parseStageView,
  STAGE_VIEW_KEY,
  saveStageView,
} from './viewPrefs';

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

describe('viewPrefs (D-30 Orbit ⇄ Grid)', () => {
  it('defaults to the Orbit', () => {
    const store = new WorkspaceStorage(memory());
    expect(DEFAULT_STAGE_VIEW).toBe('orbit');
    expect(loadStageView(store)).toBe('orbit');
  });

  it('persists the Grid choice under the versioned key, on every account of the device', () => {
    const backend = memory();
    const store = new WorkspaceStorage(backend);
    expect(saveStageView('grid', store)).toBe(true);
    expect(backend.map.get(STAGE_VIEW_KEY)).toBe('"grid"');
    expect(loadStageView(store)).toBe('grid');
    store.selectAccount('someone@example.com');
    expect(loadStageView(store)).toBe('grid');
    expect(saveStageView('orbit', store)).toBe(true);
    expect(loadStageView(store)).toBe('orbit');
  });

  it('reads anything but "orbit" or "grid" as the Orbit (T-05-19-03)', () => {
    for (const raw of ['list', '', 42, null, undefined, {}, ['grid'], 'GRID', '__proto__']) {
      expect(parseStageView(raw)).toBe('orbit');
    }
    expect(parseStageView('grid')).toBe('grid');
    const backend = memory();
    backend.map.set(STAGE_VIEW_KEY, '{not json');
    expect(loadStageView(new WorkspaceStorage(backend))).toBe('orbit');
    backend.map.set(STAGE_VIEW_KEY, '"spiral"');
    expect(loadStageView(new WorkspaceStorage(backend))).toBe('orbit');
  });

  it('reports a refused write instead of swallowing it', () => {
    const refusing: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    expect(saveStageView('grid', new WorkspaceStorage(refusing))).toBe(false);
  });
});
