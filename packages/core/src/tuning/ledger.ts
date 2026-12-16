/**
 * The immutable TuningLedger (TUNE-01 / §4.3): deterministic diff generation, append-only entry
 * minting, and 1-click rollback. Audit integrity depends on two properties enforced here:
 *   - diffs are a pure, deterministically-ordered function of (before, after) — the same change
 *     always produces the same diff list, so the Why overlay and the store render stably;
 *   - rollback is IMMUTABLE and append-only — `applyRollback` returns a NEW profile, and reverting
 *     an entry means minting a FRESH entry that carries `revertedByEntryId`, never editing the
 *     original (the ledger is never mutated in place).
 *
 * Time and entropy are INJECTED: ids come from the caller's ULID factory (`mint`) and `createdAt` is
 * a caller-supplied ISO string from the injected Clock — this module reads neither the ambient clock
 * nor ambient entropy (ENG-06). Pure, zero-dep (ADR-0001).
 */

import type {
  AttentionTuning,
  IntakeTuning,
  TuningActor,
  TuningChangeDiff,
  TuningLedgerEntry,
  TuningProfile,
} from './types.js';

/**
 * The diffable leaf paths, in a FIXED order so diff output is deterministic. Nested leaves
 * (salience offsets, intake fields, attention fields) are expanded in declaration order; the
 * `intentionalGate` sub-object and `schedule`/`lockedKnobs` arrays are compared as whole values.
 */
const SALIENCE_KEYS = ['wD', 'wH', 'wA', 'wV', 'wF', 'wN', 'wQ'] as const;
const INTAKE_KEYS: readonly (keyof IntakeTuning)[] = [
  'halfLifeHours',
  'diversityFloorPct',
  'indieBias',
  'dropCap',
  'calmHeadlines',
  'scrollFriction',
  'intentionalGate',
];
const ATTENTION_KEYS: readonly (keyof AttentionTuning)[] = [
  'density',
  'bandwidth',
  'horizonLens',
  'sensory',
  'interruptPreset',
  'refreshMultiplier',
  'attentionBudgetMin',
  'privacyCurtainActive',
  'essentialOnlyActive',
  'rapidKeyboardTriage',
];
const TOP_LEVEL_KEYS: readonly (keyof TuningProfile)[] = [
  'disclosureLevel',
  'activePreset',
  'chronotype',
  'aiAutonomy',
  'schedule',
  'lockedKnobs',
];

/** Structural equality by canonical JSON (keys compared by value; arrays by order). */
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Produce the ordered diff of two profiles. Each changed leaf yields one `TuningChangeDiff` whose
 * `path` is a dotted accessor (`salienceOffsets.wH`, `attention.bandwidth`, `intake.halfLifeHours`).
 * Unchanged leaves produce nothing. `profileId`, `schemaVersion`, and `updatedAt` are metadata and
 * are never diffed (they are not user intent).
 */
export const diffProfiles = (
  before: TuningProfile,
  after: TuningProfile,
): readonly TuningChangeDiff[] => {
  const diffs: TuningChangeDiff[] = [];

  for (const key of SALIENCE_KEYS) {
    const b = before.salienceOffsets[key];
    const a = after.salienceOffsets[key];
    if (b !== a) {
      diffs.push({ path: `salienceOffsets.${key}`, before: b, after: a });
    }
  }
  for (const key of INTAKE_KEYS) {
    const b = before.intake[key];
    const a = after.intake[key];
    if (!sameValue(b, a)) {
      diffs.push({ path: `intake.${key}`, before: b, after: a });
    }
  }
  for (const key of ATTENTION_KEYS) {
    const b = before.attention[key];
    const a = after.attention[key];
    if (b !== a) {
      diffs.push({ path: `attention.${key}`, before: b, after: a });
    }
  }
  for (const key of TOP_LEVEL_KEYS) {
    const b = before[key];
    const a = after[key];
    if (!sameValue(b, a)) {
      diffs.push({ path: key, before: b, after: a });
    }
  }

  return diffs;
};

/** Optional, present-or-absent ledger-entry fields (exactOptionalPropertyTypes: never `| undefined`). */
export interface LedgerEntryOptions {
  readonly createdAt?: string;
  readonly evidenceSummary?: string;
  readonly proposalId?: string;
  readonly revertedByEntryId?: string;
}

/**
 * Mint a new, immutable ledger entry. `mint` is the injected ULID factory (never an ambient entropy
 * source); `createdAt` is a caller-supplied ISO string from the injected Clock (default empty, so the
 * caller must stamp it from the clock — this module never reads the ambient clock). Optional fields
 * are built by conditional spread so they are absent, not `| undefined`, when not provided.
 */
export const makeLedgerEntry = (
  actor: TuningActor,
  reason: string,
  diffs: readonly TuningChangeDiff[],
  mint: () => string,
  options: LedgerEntryOptions = {},
): TuningLedgerEntry => ({
  id: mint(),
  createdAt: options.createdAt ?? '',
  actor,
  reason,
  diffs,
  ...(options.evidenceSummary !== undefined ? { evidenceSummary: options.evidenceSummary } : {}),
  ...(options.proposalId !== undefined ? { proposalId: options.proposalId } : {}),
  ...(options.revertedByEntryId !== undefined
    ? { revertedByEntryId: options.revertedByEntryId }
    : {}),
});

/** Set a dotted leaf path on a profile, returning a NEW profile (immutable). */
const setPath = (profile: TuningProfile, path: string, value: unknown): TuningProfile => {
  if (path.startsWith('salienceOffsets.')) {
    const key = path.slice('salienceOffsets.'.length) as (typeof SALIENCE_KEYS)[number];
    return {
      ...profile,
      salienceOffsets: { ...profile.salienceOffsets, [key]: value as number },
    };
  }
  if (path.startsWith('intake.')) {
    const key = path.slice('intake.'.length) as keyof IntakeTuning;
    return { ...profile, intake: { ...profile.intake, [key]: value } as IntakeTuning };
  }
  if (path.startsWith('attention.')) {
    const key = path.slice('attention.'.length) as keyof AttentionTuning;
    return {
      ...profile,
      attention: { ...profile.attention, [key]: value } as AttentionTuning,
    };
  }
  return { ...profile, [path]: value } as TuningProfile;
};

/**
 * Invert an entry's diffs onto `current`, returning a NEW profile that restores the pre-entry state
 * (1-click rollback). The ledger is append-only: the caller records a FRESH entry with
 * `revertedByEntryId` set to the reverted entry's id — this function never touches `entryToRevert`.
 */
export const applyRollback = (
  current: TuningProfile,
  entryToRevert: TuningLedgerEntry,
): TuningProfile => {
  let next = current;
  for (const diff of entryToRevert.diffs) {
    next = setPath(next, diff.path, diff.before);
  }
  return next;
};
