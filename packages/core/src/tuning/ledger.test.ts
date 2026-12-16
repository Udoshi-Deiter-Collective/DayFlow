import { describe, expect, it } from 'vitest';
import { applyRollback, diffProfiles, makeLedgerEntry } from './ledger.js';
import type { TuningProfile } from './types.js';

const baseProfile: TuningProfile = {
  schemaVersion: 1,
  profileId: 'p1',
  disclosureLevel: 'L1',
  activePreset: 'orient',
  salienceOffsets: { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 },
  intake: {
    halfLifeHours: 72,
    diversityFloorPct: 20,
    indieBias: 50,
    dropCap: 5,
    calmHeadlines: false,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'brief_2m',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('diffProfiles', () => {
  it('returns no diffs for identical profiles', () => {
    expect(diffProfiles(baseProfile, baseProfile)).toEqual([]);
  });

  it('names a changed salience offset path with before/after', () => {
    const after: TuningProfile = {
      ...baseProfile,
      salienceOffsets: { ...baseProfile.salienceOffsets, wH: 0.06 },
    };
    const diffs = diffProfiles(baseProfile, after);
    expect(diffs).toContainEqual({ path: 'salienceOffsets.wH', before: 0, after: 0.06 });
    expect(diffs).toHaveLength(1);
  });

  it('names a changed attention enum path', () => {
    const after: TuningProfile = {
      ...baseProfile,
      attention: { ...baseProfile.attention, bandwidth: 'deep_10m' },
    };
    const diffs = diffProfiles(baseProfile, after);
    expect(diffs).toContainEqual({
      path: 'attention.bandwidth',
      before: 'brief_2m',
      after: 'deep_10m',
    });
  });

  it('names a changed intake field path (intake-diff branch)', () => {
    const after: TuningProfile = {
      ...baseProfile,
      intake: { ...baseProfile.intake, halfLifeHours: 48 },
    };
    const diffs = diffProfiles(baseProfile, after);
    expect(diffs).toContainEqual({ path: 'intake.halfLifeHours', before: 72, after: 48 });
  });

  it('names a changed intake.intentionalGate sub-object (compared whole by value)', () => {
    const after: TuningProfile = {
      ...baseProfile,
      intake: {
        ...baseProfile.intake,
        intentionalGate: { enabled: true, gatedSourceIds: [], releaseCondition: 'focus_block_end' },
      },
    };
    const diffs = diffProfiles(baseProfile, after);
    expect(diffs.some((d) => d.path === 'intake.intentionalGate')).toBe(true);
  });

  it('emits diffs in a deterministic, stable path order', () => {
    const after: TuningProfile = {
      ...baseProfile,
      activePreset: 'focus',
      salienceOffsets: { ...baseProfile.salienceOffsets, wD: -0.04, wH: 0.06 },
      attention: { ...baseProfile.attention, density: 'compact' },
    };
    const first = diffProfiles(baseProfile, after).map((d) => d.path);
    const second = diffProfiles(baseProfile, after).map((d) => d.path);
    expect(first).toEqual(second);
    // activePreset sorts before salienceOffsets.* sorts before attention.* is NOT required, but the
    // order must be internally consistent and salience leaves must appear in wD..wQ order.
    const salience = first.filter((p) => p.startsWith('salienceOffsets.'));
    expect(salience).toEqual(['salienceOffsets.wD', 'salienceOffsets.wH']);
  });
});

describe('makeLedgerEntry', () => {
  it('mints an entry with the injected id and no optional fields when none given', () => {
    let n = 0;
    const mint = (): string => `ULID-${++n}`;
    const diffs = diffProfiles(baseProfile, {
      ...baseProfile,
      activePreset: 'focus',
    });
    const entry = makeLedgerEntry('user', 'switched to focus', diffs, mint);
    expect(entry.id).toBe('ULID-1');
    expect(entry.actor).toBe('user');
    expect(entry.reason).toBe('switched to focus');
    expect(entry.diffs).toEqual(diffs);
    expect('evidenceSummary' in entry).toBe(false);
    expect('proposalId' in entry).toBe(false);
    expect('revertedByEntryId' in entry).toBe(false);
  });

  it('includes optional fields only when provided (exactOptionalPropertyTypes-safe)', () => {
    const mint = (): string => 'ULID-X';
    const entry = makeLedgerEntry('deterministic_calibrator', 'bounded nudge', [], mint, {
      evidenceSummary: 'affinity EWMA shift',
      proposalId: 'prop-7',
    });
    expect(entry.evidenceSummary).toBe('affinity EWMA shift');
    expect(entry.proposalId).toBe('prop-7');
  });

  it('does not read createdAt from an ambient clock — it is a provided ISO string', () => {
    const mint = (): string => 'ULID-Y';
    const entry = makeLedgerEntry('user', 'x', [], mint, {
      createdAt: '2026-05-05T05:05:05.000Z',
    });
    expect(entry.createdAt).toBe('2026-05-05T05:05:05.000Z');
  });
});

describe('applyRollback (immutable, 1-click)', () => {
  it('restores the exact prior profile by inverting the entry diffs', () => {
    const after: TuningProfile = {
      ...baseProfile,
      activePreset: 'markets',
      salienceOffsets: { ...baseProfile.salienceOffsets, wV: 0.08 },
      attention: { ...baseProfile.attention, density: 'compact' },
    };
    const diffs = diffProfiles(baseProfile, after);
    const entry = makeLedgerEntry('user', 'to markets', diffs, () => 'ULID-1');

    const rolledBack = applyRollback(after, entry);
    expect(rolledBack).toEqual(baseProfile);
  });

  it('rolls back an intake field change (intake. setPath branch)', () => {
    const after: TuningProfile = {
      ...baseProfile,
      intake: { ...baseProfile.intake, diversityFloorPct: 55 },
    };
    const diffs = diffProfiles(baseProfile, after);
    const entry = makeLedgerEntry('user', 'raise diversity floor', diffs, () => 'ULID-1');
    const rolledBack = applyRollback(after, entry);
    expect(rolledBack.intake.diversityFloorPct).toBe(20);
    expect(rolledBack).toEqual(baseProfile);
  });

  it('rolls back an attention field change (attention. setPath branch)', () => {
    const after: TuningProfile = {
      ...baseProfile,
      attention: { ...baseProfile.attention, interruptPreset: 'emergencies_only' },
    };
    const diffs = diffProfiles(baseProfile, after);
    const entry = makeLedgerEntry('user', 'quieter interrupts', diffs, () => 'ULID-1');
    expect(applyRollback(after, entry)).toEqual(baseProfile);
  });

  it('is immutable — does not mutate the current profile', () => {
    const after: TuningProfile = {
      ...baseProfile,
      salienceOffsets: { ...baseProfile.salienceOffsets, wQ: 0.06 },
    };
    const diffs = diffProfiles(baseProfile, after);
    const entry = makeLedgerEntry('user', 'quietude up', diffs, () => 'ULID-1');
    const snapshot = structuredClone(after);
    applyRollback(after, entry);
    expect(after).toEqual(snapshot);
  });

  it('the ledger is append-only: rollback produces a NEW entry carrying revertedByEntryId', () => {
    const after: TuningProfile = { ...baseProfile, activePreset: 'focus' };
    const diffs = diffProfiles(baseProfile, after);
    const original = makeLedgerEntry('user', 'to focus', diffs, () => 'ULID-1');

    // The reverting entry references the original and inverts its diffs — the original is unchanged.
    const revertDiffs = diffProfiles(after, applyRollback(after, original));
    const revertEntry = makeLedgerEntry('user', 'undo', revertDiffs, () => 'ULID-2', {
      revertedByEntryId: original.id,
    });
    expect(revertEntry.revertedByEntryId).toBe('ULID-1');
    expect(original.revertedByEntryId).toBeUndefined();
  });
});
