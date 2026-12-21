/**
 * Keyboard preferences (WCAG 2.1.4 Character Key Shortcuts). Single-character shortcuts (T, P, G,
 * /, J, K, S, X, M, Z) can be turned off from the ⌘K palette; ⌘K / Ctrl+K and Escape always work.
 *
 * Stored unscoped: someone who turns single keys off because they use speech input or a switch
 * device needs that on every account on this device, including before sign-in.
 */

import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS, type WorkspaceStorage, workspaceStorage } from './storage';

export interface KeyboardPrefs {
  readonly singleKeyShortcuts: boolean;
}

export const DEFAULT_KEYBOARD_PREFS: KeyboardPrefs = Object.freeze({ singleKeyShortcuts: true });

const UNSCOPED = { scoped: false } as const;

/** Narrow an untrusted stored value; anything unexpected reads as the default. */
export function parseKeyboardPrefs(raw: unknown): KeyboardPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_KEYBOARD_PREFS;
  const value = (raw as Record<string, unknown>)['singleKeyShortcuts'];
  return typeof value === 'boolean' ? { singleKeyShortcuts: value } : DEFAULT_KEYBOARD_PREFS;
}

export function loadKeyboardPrefs(store: WorkspaceStorage = workspaceStorage): KeyboardPrefs {
  return parseKeyboardPrefs(store.getJson<unknown>(STORAGE_KEYS.keyboard, null, UNSCOPED));
}

export function saveKeyboardPrefs(
  prefs: KeyboardPrefs,
  store: WorkspaceStorage = workspaceStorage,
): boolean {
  return store.setJson(
    STORAGE_KEYS.keyboard,
    { singleKeyShortcuts: prefs.singleKeyShortcuts },
    UNSCOPED,
  );
}

// useSyncExternalStore needs a stable snapshot: re-read only when the storage version moves, and
// keep the previous object when the value did not change.
let cached: { readonly version: number; readonly prefs: KeyboardPrefs } | null = null;

const snapshot = (): KeyboardPrefs => {
  const version = workspaceStorage.getVersion();
  if (cached?.version === version) return cached.prefs;
  const next = loadKeyboardPrefs();
  const prefs =
    cached && cached.prefs.singleKeyShortcuts === next.singleKeyShortcuts ? cached.prefs : next;
  cached = { version, prefs };
  return prefs;
};

const serverSnapshot = (): KeyboardPrefs => DEFAULT_KEYBOARD_PREFS;

const subscribe = (onChange: () => void): (() => void) => workspaceStorage.subscribe(onChange);

/** The live keyboard preferences; re-renders when they change in this tab or another. */
export function useKeyboardPrefs(): KeyboardPrefs {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
