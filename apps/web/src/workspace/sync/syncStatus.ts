/**
 * What the rest of the app knows about sync. Kept small and free of imports: the Tasks and Notebook
 * tabs show the state, while the encryption loads only for accounts that sync.
 */

import { useSyncExternalStore } from 'react';

export type SyncProblem = 'offline' | 'full' | 'damaged' | 'too-large' | 'storage';
export type SyncStatus =
  /** Not known yet, or not signed in. */
  | { readonly kind: 'unknown' }
  /** The account has no synced copy. */
  | { readonly kind: 'off' }
  /** It has one, and this device needs the passphrase. */
  | { readonly kind: 'locked'; readonly replaced: boolean }
  | {
      readonly kind: 'on';
      readonly syncedAt: number | null;
      readonly problem: SyncProblem | null;
      /** Files on pages here that no device has uploaded yet. */
      readonly missingFiles: number;
    };
export type SyncScreen = 'status' | 'replace';

interface State {
  readonly status: SyncStatus;
  readonly screen: SyncScreen | null;
}

let state: State = { status: { kind: 'unknown' }, screen: null };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const setSyncStatus = (status: SyncStatus): void => set({ status });
export const openSyncDialog = (screen: SyncScreen = 'status'): void => set({ screen });
export const closeSyncDialog = (): void => set({ screen: null });
export const useSyncState = (): State => useSyncExternalStore(subscribe, () => state);
