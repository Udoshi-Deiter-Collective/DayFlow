/**
 * The authoritative core tuning profile and its ledger (D-23, TUNE-03). Every change mints a core
 * ledger entry (`makeLedgerEntry`); rollbacks go through `applyRollback` and append a new entry
 * that names the reverted one, so the ledger is append-only (T-05-18-03).
 *
 * Persistence: the localStorage mirror is written first and synchronously, so a change survives a
 * failing or absent store. When a DB is attached, the same profile and entries are written to the
 * store v3 `tuning_profile` / `tuning_ledger` tables as well.
 *
 * A stored mirror is untrusted local state (T-05-18-02): it goes through the same validation as a
 * pasted code, and an unreadable mirror is rebuilt from the 5.1 tuning with a ledger note.
 */

import {
  applyRollback,
  type TuningLedgerEntry as CoreTuningLedgerEntry,
  diffProfiles,
  encodeTuningCode as encodeCoreTuningCode,
  makeLedgerEntry,
  type TuningActor,
  type TuningProfile,
} from '@dayflow/core';
import type { DbClient } from '../../store-host/db-client';
import type { StorageLike } from './storage';
import { CORE_BASE_PROFILE, decodeAnyTuningCode, legacyToCore } from './tuningBridge';
import type { TuningConfig } from './tuningCodec';

export const CORE_TUNING_KEY = 'df_tuning_core_v1';
export const IMPORT_REASON = 'Imported your earlier tuning';
export const REBUILT_REASON = 'Your saved tuning could not be read, so it was rebuilt';
export const IMPORT_CODE_REASON = 'Imported a tuning code';

/** Newest-first ledger cap on this device; the store keeps the full history. */
const MAX_LEDGER = 200;
const MAX_REASON = 140;

export type TuningDb = Pick<
  DbClient,
  'readTuningProfile' | 'writeTuningProfile' | 'appendTuningLedger' | 'readTuningLedger'
>;

export interface CoreTuningStore {
  getProfile(): TuningProfile;
  /** Newest first. */
  getLedger(): readonly CoreTuningLedgerEntry[];
  update(patch: (p: TuningProfile) => TuningProfile, reason: string, actor?: TuningActor): boolean;
  rollback(entryId: string): boolean;
  importCode(raw: string): boolean;
  exportCode(): string;
  attachDb(db: TuningDb): Promise<void>;
  subscribe(fn: () => void): () => void;
}

export interface CoreTuningStoreDeps {
  readonly storage: StorageLike;
  /** The user's 5.1 tuning, normalized. */
  readonly legacy: TuningConfig;
  /** False for a first-time user: nothing to import, so no import entry is written. */
  readonly hasLegacy?: boolean;
  now(): number;
  ulid(): string;
  /** A store write failed; the change is still kept on this device. */
  onPersistError?(err: unknown): void;
}

interface Mirror {
  readonly profile: TuningProfile;
  readonly ledger: readonly CoreTuningLedgerEntry[];
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const ACTORS = new Set<string>([
  'user',
  'preset',
  'chronotype_schedule',
  'doorway_trigger',
  'deterministic_calibrator',
  'ai_proposal_accepted',
  'ai_auto_guarded',
]);

const DISCLOSURE = new Set<string>(['L0', 'L1', 'L2', 'L3']);
const AUTONOMY = new Set<string>(['off', 'suggest', 'auto_guarded']);
const PRESETS = new Set<string>(['orient', 'focus', 'markets', 'culture', 'essential', 'custom']);
const LOCKABLE = new Set<string>([
  'salienceOffsets',
  'bandwidth',
  'density',
  'sensory',
  'interruptPreset',
  'halfLifeHours',
  'diversityFloorPct',
  'indieBias',
  'dropCap',
  'attentionBudgetMin',
  'horizonLens',
  'chronotype',
]);
const MAX_WINDOWS = 24;

const isHour = (x: unknown): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 23;

/** The profile fields a code does not carry (it is device state, not a shareable preference). */
const readDeviceFields = (
  stored: Record<string, unknown>,
): Pick<TuningProfile, 'disclosureLevel' | 'aiAutonomy' | 'lockedKnobs' | 'schedule'> => {
  const disclosure = stored['disclosureLevel'];
  const autonomy = stored['aiAutonomy'];
  const locked = Array.isArray(stored['lockedKnobs']) ? stored['lockedKnobs'] : [];
  const schedule = Array.isArray(stored['schedule']) ? stored['schedule'] : [];
  return {
    disclosureLevel:
      typeof disclosure === 'string' && DISCLOSURE.has(disclosure)
        ? (disclosure as TuningProfile['disclosureLevel'])
        : CORE_BASE_PROFILE.disclosureLevel,
    aiAutonomy:
      typeof autonomy === 'string' && AUTONOMY.has(autonomy)
        ? (autonomy as TuningProfile['aiAutonomy'])
        : CORE_BASE_PROFILE.aiAutonomy,
    lockedKnobs: locked.filter(
      (k): k is TuningProfile['lockedKnobs'][number] => typeof k === 'string' && LOCKABLE.has(k),
    ),
    schedule: schedule.slice(0, MAX_WINDOWS).flatMap((w) =>
      isRecord(w) &&
      typeof w['id'] === 'string' &&
      typeof w['label'] === 'string' &&
      w['label'].length <= MAX_REASON &&
      isHour(w['startHourLocal']) &&
      isHour(w['endHourLocal']) &&
      typeof w['presetId'] === 'string' &&
      PRESETS.has(w['presetId'])
        ? [
            {
              id: w['id'],
              label: w['label'],
              startHourLocal: w['startHourLocal'],
              endHourLocal: w['endHourLocal'],
              presetId: w['presetId'] as TuningProfile['activePreset'],
            },
          ]
        : [],
    ),
  };
};

const clipReason = (reason: string): string =>
  reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason;

/** Validate one stored ledger entry; anything malformed is dropped. */
const readEntry = (x: unknown): CoreTuningLedgerEntry | null => {
  if (!isRecord(x)) return null;
  const { id, createdAt, actor, reason, diffs, revertedByEntryId } = x;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  if (typeof createdAt !== 'string' || typeof reason !== 'string') return null;
  if (typeof actor !== 'string' || !ACTORS.has(actor)) return null;
  if (!Array.isArray(diffs)) return null;
  const cleanDiffs = diffs.flatMap((d) =>
    isRecord(d) && typeof d['path'] === 'string' && d['path'].length <= 64
      ? [{ path: d['path'], before: d['before'], after: d['after'] }]
      : [],
  );
  return {
    id,
    createdAt,
    actor: actor as TuningActor,
    reason: clipReason(reason),
    diffs: cleanDiffs,
    ...(typeof revertedByEntryId === 'string' ? { revertedByEntryId } : {}),
  };
};

/**
 * Read the mirror through the code validator: the stored profile is re-encoded as a code and
 * decoded onto the base, then the local-only fields (faucets, curtain) are restored from storage.
 */
const readMirror = (raw: string): Mirror | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed['profile'])) return null;
  const stored = parsed['profile'];
  let code: string;
  try {
    code = encodeCoreTuningCode(stored as unknown as TuningProfile);
  } catch {
    return null;
  }
  const decoded = decodeAnyTuningCode(code, CORE_BASE_PROFILE);
  if (decoded.kind !== 'core') return null;
  const intake = isRecord(stored['intake']) ? stored['intake'] : {};
  const gate = isRecord(intake['intentionalGate']) ? intake['intentionalGate'] : {};
  const gated = Array.isArray(gate['gatedSourceIds'])
    ? gate['gatedSourceIds'].filter((id): id is string => typeof id === 'string')
    : [];
  const attention = isRecord(stored['attention']) ? stored['attention'] : {};
  const withLocal = decodeAnyTuningCode(code, {
    ...CORE_BASE_PROFILE,
    intake: {
      ...CORE_BASE_PROFILE.intake,
      intentionalGate: { ...CORE_BASE_PROFILE.intake.intentionalGate, gatedSourceIds: gated },
    },
    attention: {
      ...CORE_BASE_PROFILE.attention,
      privacyCurtainActive: attention['privacyCurtainActive'] === true,
    },
  });
  if (withLocal.kind !== 'core') return null;
  const updatedAt = typeof stored['updatedAt'] === 'string' ? stored['updatedAt'] : '';
  const ledger = Array.isArray(parsed['ledger'])
    ? parsed['ledger'].flatMap((e) => {
        const entry = readEntry(e);
        return entry ? [entry] : [];
      })
    : [];
  return {
    profile: {
      ...withLocal.profile,
      ...readDeviceFields(stored),
      ...(updatedAt ? { updatedAt } : {}),
    },
    ledger: ledger.slice(0, MAX_LEDGER),
  };
};

export const createCoreTuningStore = (deps: CoreTuningStoreDeps): CoreTuningStore => {
  const listeners = new Set<() => void>();
  const pendingDb: CoreTuningLedgerEntry[] = [];
  let db: TuningDb | null = null;
  const iso = (): string => new Date(deps.now()).toISOString();

  const writeMirror = (): void => {
    try {
      deps.storage.setItem(CORE_TUNING_KEY, JSON.stringify({ profile, ledger }));
    } catch (err) {
      deps.onPersistError?.(err);
    }
  };

  const writeDb = (entry: CoreTuningLedgerEntry | null): void => {
    if (db === null) {
      if (entry) pendingDb.push(entry);
      if (pendingDb.length > MAX_LEDGER) pendingDb.shift();
      return;
    }
    const target = db;
    const snapshot = profile;
    void (async () => {
      try {
        await target.writeTuningProfile(snapshot);
        if (entry) await target.appendTuningLedger(entry);
      } catch (err) {
        deps.onPersistError?.(err);
      }
    })();
  };

  const commit = (next: TuningProfile, entry: CoreTuningLedgerEntry): void => {
    profile = next;
    ledger = [entry, ...ledger].slice(0, MAX_LEDGER);
    writeMirror();
    writeDb(entry);
    for (const fn of [...listeners]) fn();
  };

  // --- boot: the mirror, else a one-time import of the 5.1 tuning -------------------------------
  let profile: TuningProfile;
  let ledger: readonly CoreTuningLedgerEntry[] = [];
  let raw: string | null = null;
  try {
    raw = deps.storage.getItem(CORE_TUNING_KEY);
  } catch {
    raw = null;
  }
  const mirror = raw === null ? null : readMirror(raw);
  if (mirror) {
    profile = mirror.profile;
    ledger = mirror.ledger;
  } else {
    const imported = { ...legacyToCore(deps.legacy, CORE_BASE_PROFILE), updatedAt: iso() };
    profile = imported;
    const reason = raw !== null ? REBUILT_REASON : IMPORT_REASON;
    if (raw !== null || deps.hasLegacy !== false) {
      const entry = makeLedgerEntry(
        'user',
        reason,
        diffProfiles(CORE_BASE_PROFILE, imported),
        deps.ulid,
        { createdAt: iso() },
      );
      ledger = [entry];
      pendingDb.push(entry);
    }
    writeMirror();
  }

  const update: CoreTuningStore['update'] = (patch, reason, actor = 'user') => {
    const before = profile;
    const proposed = patch(before);
    const diffs = diffProfiles(before, proposed);
    if (diffs.length === 0) return false;
    const createdAt = iso();
    const entry = makeLedgerEntry(actor, clipReason(reason), diffs, deps.ulid, { createdAt });
    commit({ ...proposed, updatedAt: createdAt }, entry);
    return true;
  };

  return {
    getProfile: () => profile,
    getLedger: () => ledger,
    update,
    rollback: (entryId) => {
      const target = ledger.find((e) => e.id === entryId);
      if (!target) return false;
      const next = applyRollback(profile, target);
      const diffs = diffProfiles(profile, next);
      if (diffs.length === 0) return false;
      const createdAt = iso();
      const entry = makeLedgerEntry(
        'user',
        clipReason(`Undid: ${target.reason}`),
        diffs,
        deps.ulid,
        {
          createdAt,
          revertedByEntryId: target.id,
        },
      );
      commit({ ...next, updatedAt: createdAt }, entry);
      return true;
    },
    importCode: (code) => {
      const decoded = decodeAnyTuningCode(code, profile);
      if (decoded.kind === 'invalid') return false;
      update(() => decoded.profile, IMPORT_CODE_REASON);
      return true;
    },
    exportCode: () => encodeCoreTuningCode(profile),
    attachDb: async (next) => {
      db = next;
      const queued = pendingDb.splice(0, pendingDb.length);
      try {
        const known = new Set((await next.readTuningLedger(500)).map((e) => e.id));
        await next.writeTuningProfile(profile);
        // `queued` is in the order the changes happened, so the store appends them oldest first.
        for (const entry of queued) {
          if (!known.has(entry.id)) await next.appendTuningLedger(entry);
        }
      } catch (err) {
        deps.onPersistError?.(err);
      }
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
};

/** What the workspace's account-scoped storage needs to back the mirror. */
export interface ScopedStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  removeItem(key: string): boolean;
}

/**
 * The account-scoped workspace storage as a `StorageLike`. A refused write throws, so the store
 * reports it through `onPersistError` instead of dropping it silently.
 */
export const scopedTuningStorage = (scoped: ScopedStorage): StorageLike => ({
  getItem: (key) => scoped.getItem(key),
  setItem: (key, value) => {
    if (!scoped.setItem(key, value)) throw new Error('Storage refused the tuning mirror');
  },
  removeItem: (key) => {
    scoped.removeItem(key);
  },
});
