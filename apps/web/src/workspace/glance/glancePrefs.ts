/**
 * Which copy of a Glance preference counts. Every preference carries the time it was last chosen, so
 * the newest choice wins between devices, tabs, and before and after signing in. A value without a
 * time is from an older version, or a default, and never replaces a dated choice.
 */

import { STORAGE_KEYS, workspaceStorage } from '../state/storage';
import {
  defaultGlanceStore,
  type GlancePersistedStore,
  type GlancePrefs,
  type GlancePrefsAt,
  loadGlanceStore,
  normalizeGlanceStore,
} from './glanceStore';

type Prefs = Pick<GlancePersistedStore, 'prefs' | 'prefsAt'>;

/**
 * Not sent to other devices: how Glance is laid out here, whether this device takes part in the
 * sync, and the wake word, which would turn on the microphone of a device nobody asked.
 */
const THIS_DEVICE = [
  'syncEnabled',
  'wakeWord',
  'docked',
  'expanded',
  'layoutMode',
] as const satisfies readonly (keyof GlancePrefs)[];
export type SyncedPrefs = Omit<GlancePrefs, (typeof THIS_DEVICE)[number]>;

const DEFAULTS = defaultGlanceStore().prefs;
const ALL = Object.keys(DEFAULTS) as readonly (keyof GlancePrefs)[];
const LOCAL_ONLY = new Set<keyof GlancePrefs>(THIS_DEVICE);
const SYNCED = ALL.filter((key) => !LOCAL_ONLY.has(key));

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);
const pick = (from: object, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(from).filter(([key]) => keys.includes(key)));

const changedPrefs = (before: Prefs, after: Prefs): readonly (keyof GlancePrefs)[] =>
  ALL.filter((key) => !same(before.prefs[key], after.prefs[key]));

/** `after`, with the time noted on every preference that differs from `before`. */
export const stampPrefs = (
  before: GlancePersistedStore,
  after: GlancePersistedStore,
  now = Date.now(),
): GlancePersistedStore => {
  if (before.prefs === after.prefs) return after;
  const changed = changedPrefs(before, after);
  if (changed.length === 0) return after;
  const times = Object.fromEntries(changed.map((key) => [key, now]));
  return { ...after, prefsAt: { ...after.prefsAt, ...times } };
};

export const syncedPrefsChanged = (before: Prefs, after: Prefs): boolean =>
  before.prefs !== after.prefs && changedPrefs(before, after).some((key) => SYNCED.includes(key));

export const prefsForCloud = (
  store: Prefs,
): { readonly prefs: SyncedPrefs; readonly prefsAt: GlancePrefsAt } => ({
  prefs: pick(store.prefs, SYNCED) as unknown as SyncedPrefs,
  prefsAt: pick(store.prefsAt, SYNCED) as GlancePrefsAt,
});

/** Whether this device knows of a newer choice than the other copy. */
export const hasNewerPrefs = (mine: Prefs, other: Prefs): boolean =>
  SYNCED.some((key) => (mine.prefsAt[key] ?? 0) > (other.prefsAt[key] ?? 0));

const mergeKeys = (
  local: Prefs,
  other: Prefs,
  keys: readonly (keyof GlancePrefs)[],
  now: number,
  undated: boolean,
): Prefs => {
  const taken = keys.filter((key) => {
    const mine = local.prefsAt[key] ?? 0;
    // A clock that runs ahead must not win for good.
    const theirs = Math.min(other.prefsAt[key] ?? 0, now);
    if (theirs > mine) return true;
    return undated && theirs === 0 && mine === 0 && same(local.prefs[key], DEFAULTS[key]);
  });
  const times = Object.entries(pick(other.prefsAt, taken)).map(
    ([key, at]) => [key, Math.min(Number(at), now)] as const,
  );
  return {
    prefs: { ...local.prefs, ...pick(other.prefs, taken) },
    prefsAt: { ...local.prefsAt, ...Object.fromEntries(times) },
  };
};

export const mergeRemotePrefs = (local: Prefs, remote: Prefs, now = Date.now()): Prefs => {
  const merged = mergeKeys(local, remote, SYNCED, now, true);
  if (merged.prefsAt.appLaunchPrefs !== undefined) return merged;
  // Neither copy is dated, so keep the app choices of both.
  const appLaunchPrefs = { ...remote.prefs.appLaunchPrefs, ...local.prefs.appLaunchPrefs };
  return { ...merged, prefs: { ...merged.prefs, appLaunchPrefs } };
};

/** Newer choices another tab wrote to this device. */
export const withStoredPrefs = (
  store: GlancePersistedStore,
  now = Date.now(),
): GlancePersistedStore => ({ ...store, ...mergeKeys(store, loadGlanceStore(), ALL, now, false) });

/**
 * The stored Glance data. For an account, preferences chosen in this browser before signing in come
 * along when they are newer. Nothing goes the other way: a guest never sees an account's choices.
 */
export const loadGlanceWithPrefs = (now = Date.now()): GlancePersistedStore => {
  const own = loadGlanceStore();
  if (workspaceStorage.getAccountId() === null) return own;
  const guest = workspaceStorage.getJson<unknown>(STORAGE_KEYS.glance, null, { scoped: false });
  if (guest === null) return own;
  return { ...own, ...mergeKeys(own, normalizeGlanceStore(guest), ALL, now, false) };
};
