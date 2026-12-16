import type { TuningLedgerEntry, TuningProfile } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { type Db, openNodeDb } from '../db.js';
import { MIGRATIONS } from '../migrations/list.js';
import { migrate } from '../migrations/run.js';
import {
  appendLedgerEntry,
  readActiveMutedTopics,
  readLedger,
  readTuningProfile,
  upsertMutedTopic,
  upsertTuningProfile,
} from './tuning.js';

const freshV3Db = async (): Promise<Db> => {
  const db = openNodeDb();
  await migrate(db, MIGRATIONS);
  return db;
};

const sampleProfile: TuningProfile = {
  schemaVersion: 1,
  profileId: 'profile-1',
  disclosureLevel: 'L2',
  activePreset: 'focus',
  salienceOffsets: { wD: -0.04, wH: 0.06, wA: 0.03, wV: 0, wF: 0, wN: -0.02, wQ: 0.02 },
  intake: {
    halfLifeHours: 48,
    diversityFloorPct: 30,
    indieBias: 60,
    dropCap: 10,
    calmHeadlines: true,
    scrollFriction: 'mindful_gate',
    intentionalGate: {
      enabled: true,
      gatedSourceIds: ['src-a', 'src-b'],
      releaseCondition: 'focus_block_end',
    },
  },
  attention: {
    density: 'compact',
    bandwidth: 'deep_10m',
    horizonLens: 'intraday',
    sensory: 'still',
    interruptPreset: 'emergencies_only',
    refreshMultiplier: 2,
    attentionBudgetMin: 30,
    privacyCurtainActive: true,
    essentialOnlyActive: false,
    rapidKeyboardTriage: true,
  },
  chronotype: 'late',
  schedule: [
    { id: 'w1', label: 'Morning', startHourLocal: 6, endHourLocal: 11, presetId: 'orient' },
  ],
  aiAutonomy: 'suggest',
  lockedKnobs: ['salienceOffsets', 'bandwidth'],
  updatedAt: '2026-02-01T08:00:00.000Z',
};

describe('tuning_profile repo (round-trip)', () => {
  it('upserts a profile and reads it back deep-equal', async () => {
    const db = await freshV3Db();
    upsertTuningProfile(db, sampleProfile);
    const read = readTuningProfile(db, 'profile-1');
    expect(read).toEqual(sampleProfile);
    db.close();
  });

  it('returns null for an unknown profile id', async () => {
    const db = await freshV3Db();
    expect(readTuningProfile(db, 'missing')).toBeNull();
    db.close();
  });

  it('upsert overwrites an existing profile (single active profile)', async () => {
    const db = await freshV3Db();
    upsertTuningProfile(db, sampleProfile);
    const updated: TuningProfile = { ...sampleProfile, activePreset: 'markets' };
    upsertTuningProfile(db, updated);
    expect(readTuningProfile(db, 'profile-1')?.activePreset).toBe('markets');
    db.close();
  });
});

describe('tuning_ledger repo (append-only, newest-first)', () => {
  const entry = (
    id: string,
    createdAt: string,
    extra: Partial<TuningLedgerEntry> = {},
  ): TuningLedgerEntry => ({
    id,
    createdAt,
    actor: 'user',
    reason: `change ${id}`,
    diffs: [{ path: 'activePreset', before: 'orient', after: 'focus' }],
    ...extra,
  });

  it('appends two entries and reads them newest-first', async () => {
    const db = await freshV3Db();
    appendLedgerEntry(db, entry('01HAAA', '2026-02-01T08:00:00.000Z'));
    appendLedgerEntry(db, entry('01HBBB', '2026-02-01T09:00:00.000Z'));
    const ledger = readLedger(db, 10);
    expect(ledger.map((e) => e.id)).toEqual(['01HBBB', '01HAAA']);
    db.close();
  });

  it('round-trips optional fields and the revert back-reference', async () => {
    const db = await freshV3Db();
    appendLedgerEntry(
      db,
      entry('01HCCC', '2026-02-01T10:00:00.000Z', {
        evidenceSummary: 'calibrator nudge',
        proposalId: 'prop-9',
        revertedByEntryId: '01HBBB',
      }),
    );
    const [row] = readLedger(db, 1);
    expect(row?.evidenceSummary).toBe('calibrator nudge');
    expect(row?.proposalId).toBe('prop-9');
    expect(row?.revertedByEntryId).toBe('01HBBB');
    expect(row?.diffs).toEqual([{ path: 'activePreset', before: 'orient', after: 'focus' }]);
    db.close();
  });

  it('omits optional fields when absent (exactOptionalPropertyTypes)', async () => {
    const db = await freshV3Db();
    appendLedgerEntry(db, entry('01HDDD', '2026-02-01T11:00:00.000Z'));
    const [row] = readLedger(db, 1);
    expect(row && 'evidenceSummary' in row).toBe(false);
    expect(row && 'proposalId' in row).toBe(false);
    expect(row && 'revertedByEntryId' in row).toBe(false);
    db.close();
  });
});

describe('muted_topic repo (expires_at honored)', () => {
  it('excludes a mute whose expires_at is in the past', async () => {
    const db = await freshV3Db();
    upsertMutedTopic(db, {
      topic: 'markets',
      scope: 'global',
      createdAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-02T00:00:00.000Z', // already past relative to `now` below
    });
    upsertMutedTopic(db, {
      topic: 'weather',
      scope: 'global',
      createdAt: '2026-01-01T00:00:00.000Z',
      expiresAt: null, // indefinite — always active
    });
    const active = readActiveMutedTopics(db, '2026-02-01T00:00:00.000Z');
    expect(active.map((m) => m.topic)).toEqual(['weather']);
    db.close();
  });

  it('includes a mute whose expires_at is still in the future', async () => {
    const db = await freshV3Db();
    upsertMutedTopic(db, {
      topic: 'sports',
      scope: 'board',
      createdAt: '2026-02-01T00:00:00.000Z',
      expiresAt: '2026-03-01T00:00:00.000Z',
    });
    const active = readActiveMutedTopics(db, '2026-02-15T00:00:00.000Z');
    expect(active.map((m) => m.topic)).toEqual(['sports']);
    db.close();
  });

  it('upsert on (topic, scope) replaces the expiry', async () => {
    const db = await freshV3Db();
    const base = {
      topic: 'news',
      scope: 'global',
      createdAt: '2026-02-01T00:00:00.000Z',
    };
    upsertMutedTopic(db, { ...base, expiresAt: '2026-02-02T00:00:00.000Z' });
    upsertMutedTopic(db, { ...base, expiresAt: null });
    const active = readActiveMutedTopics(db, '2026-06-01T00:00:00.000Z');
    expect(active).toHaveLength(1);
    expect(active[0]?.expiresAt).toBeNull();
    db.close();
  });
});
