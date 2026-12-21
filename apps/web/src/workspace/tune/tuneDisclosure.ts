/**
 * The Tune board's Simple / Advanced switch (Phase 4 D-11, TUNE-03). Which panel the board shows is
 * a way of looking at the tuning, not a tuning change: it lives under its own device-wide key and
 * never touches the 5.1 tuning, the core profile or either ledger (D-11 "never mutates on switch").
 *
 * 5.1 stored the switch inside the tuning (`tuning.uiMode`). That field is read once, as the
 * starting value when this key is absent; after that the stored choice wins. Only 'simple' and
 * 'advanced' are ever accepted from storage (T-05-24-02).
 */

import { useSyncExternalStore } from 'react';
import { type WorkspaceStorage, workspaceStorage } from '../state/storage';

export type TuneDisclosure = 'simple' | 'advanced';

export const TUNE_DISCLOSURE_KEY = 'df_tune_disclosure_v1';

export const DEFAULT_TUNE_DISCLOSURE: TuneDisclosure = 'simple';

const UNSCOPED = { scoped: false } as const;

/** Narrow an untrusted value; null when it is neither 'simple' nor 'advanced'. */
export function parseTuneDisclosure(raw: unknown): TuneDisclosure | null {
  return raw === 'simple' || raw === 'advanced' ? raw : null;
}

const stored = (store: WorkspaceStorage): TuneDisclosure | null =>
  parseTuneDisclosure(store.getJson<unknown>(TUNE_DISCLOSURE_KEY, null, UNSCOPED));

/** The current mode: the stored choice, else the legacy 5.1 `uiMode`, else Simple. */
export function loadTuneDisclosure(
  legacyUiMode: unknown,
  store: WorkspaceStorage = workspaceStorage,
): TuneDisclosure {
  return stored(store) ?? parseTuneDisclosure(legacyUiMode) ?? DEFAULT_TUNE_DISCLOSURE;
}

/** Persist the mode. Returns false when the device refused the write. */
export function saveTuneDisclosure(
  mode: TuneDisclosure,
  store: WorkspaceStorage = workspaceStorage,
): boolean {
  return store.setJson(
    TUNE_DISCLOSURE_KEY,
    parseTuneDisclosure(mode) ?? DEFAULT_TUNE_DISCLOSURE,
    UNSCOPED,
  );
}

/** Carry the legacy `uiMode` over once; a no-op when the key already holds a valid choice. */
export function migrateTuneDisclosure(
  legacyUiMode: unknown,
  store: WorkspaceStorage = workspaceStorage,
): TuneDisclosure {
  const current = stored(store);
  if (current !== null) return current;
  const initial = parseTuneDisclosure(legacyUiMode) ?? DEFAULT_TUNE_DISCLOSURE;
  saveTuneDisclosure(initial, store);
  return initial;
}

const subscribe = (onChange: () => void): (() => void) => workspaceStorage.subscribe(onChange);

const serverSnapshot = (): TuneDisclosure => DEFAULT_TUNE_DISCLOSURE;

/** The live mode; re-renders when it changes in this tab or another. */
export function useTuneDisclosure(legacyUiMode: unknown): TuneDisclosure {
  return useSyncExternalStore(subscribe, () => loadTuneDisclosure(legacyUiMode), serverSnapshot);
}
