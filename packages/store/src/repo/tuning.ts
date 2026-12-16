/**
 * Typed read/write over the v3 user-tuning tables (TUNE-01). Every statement is PARAMETERIZED (no
 * string interpolation of values — the SQL-injection boundary, T-04-11), JSON-shaped columns are
 * serialized with `JSON.stringify` of the typed core objects and parsed back on read.
 *
 * `tuning_ledger` is APPEND-ONLY: `appendLedgerEntry` is INSERT-only and there is deliberately no
 * UPDATE path, so a rollback is a NEW ledger row carrying `reverted_by_entry_id` (audit integrity,
 * T-04-10). `muted_topic` honors `expires_at`: a past timestamp excludes the row from the active set.
 */

import type { TuningLedgerEntry, TuningProfile } from '@widgethub/core';
import type { Db, Row } from '../db.js';

/** A persisted mute. `expiresAt === null` means indefinite. */
export interface MutedTopic {
  readonly topic: string;
  readonly scope: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

const UPSERT_PROFILE_SQL = `
INSERT INTO tuning_profile (
  profile_id, schema_version, disclosure_level, active_preset, salience_offsets,
  intake, attention, chronotype, schedule, ai_autonomy, locked_knobs, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (profile_id) DO UPDATE SET
  schema_version = excluded.schema_version,
  disclosure_level = excluded.disclosure_level,
  active_preset = excluded.active_preset,
  salience_offsets = excluded.salience_offsets,
  intake = excluded.intake,
  attention = excluded.attention,
  chronotype = excluded.chronotype,
  schedule = excluded.schedule,
  ai_autonomy = excluded.ai_autonomy,
  locked_knobs = excluded.locked_knobs,
  updated_at = excluded.updated_at`;

/** Upsert the tuning profile. JSON columns carry the serialized typed sub-objects. */
export const upsertTuningProfile = (db: Db, p: TuningProfile): void => {
  db.prepare(UPSERT_PROFILE_SQL).run(
    p.profileId,
    p.schemaVersion,
    p.disclosureLevel,
    p.activePreset,
    JSON.stringify(p.salienceOffsets),
    JSON.stringify(p.intake),
    JSON.stringify(p.attention),
    p.chronotype,
    JSON.stringify(p.schedule),
    p.aiAutonomy,
    JSON.stringify(p.lockedKnobs),
    p.updatedAt,
  );
};

const rowToProfile = (row: Row): TuningProfile => ({
  profileId: String(row['profile_id']),
  schemaVersion: Number(row['schema_version']) as 1,
  disclosureLevel: String(row['disclosure_level']) as TuningProfile['disclosureLevel'],
  activePreset: String(row['active_preset']) as TuningProfile['activePreset'],
  salienceOffsets: JSON.parse(String(row['salience_offsets'])) as TuningProfile['salienceOffsets'],
  intake: JSON.parse(String(row['intake'])) as TuningProfile['intake'],
  attention: JSON.parse(String(row['attention'])) as TuningProfile['attention'],
  chronotype: String(row['chronotype']) as TuningProfile['chronotype'],
  schedule: JSON.parse(String(row['schedule'])) as TuningProfile['schedule'],
  aiAutonomy: String(row['ai_autonomy']) as TuningProfile['aiAutonomy'],
  lockedKnobs: JSON.parse(String(row['locked_knobs'])) as TuningProfile['lockedKnobs'],
  updatedAt: String(row['updated_at']),
});

/** Read the tuning profile by id, or null when absent. */
export const readTuningProfile = (db: Db, profileId: string): TuningProfile | null => {
  const row = db.prepare(`SELECT * FROM tuning_profile WHERE profile_id = ?`).get(profileId);
  return row ? rowToProfile(row) : null;
};

const APPEND_LEDGER_SQL = `
INSERT INTO tuning_ledger (
  id, created_at, actor, reason, evidence_summary, proposal_id, diffs, reverted_by_entry_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * Append a ledger entry. INSERT-ONLY — there is no UPDATE path on `tuning_ledger` (append-only audit,
 * T-04-10). Optional fields map to NULL when absent.
 */
export const appendLedgerEntry = (db: Db, e: TuningLedgerEntry): void => {
  db.prepare(APPEND_LEDGER_SQL).run(
    e.id,
    e.createdAt,
    e.actor,
    e.reason,
    e.evidenceSummary ?? null,
    e.proposalId ?? null,
    JSON.stringify(e.diffs),
    e.revertedByEntryId ?? null,
  );
};

const rowToLedgerEntry = (row: Row): TuningLedgerEntry => {
  const evidence = row['evidence_summary'];
  const proposal = row['proposal_id'];
  const reverted = row['reverted_by_entry_id'];
  return {
    id: String(row['id']),
    createdAt: String(row['created_at']),
    actor: String(row['actor']) as TuningLedgerEntry['actor'],
    reason: String(row['reason']),
    diffs: JSON.parse(String(row['diffs'])) as TuningLedgerEntry['diffs'],
    // Optional fields are present-or-absent (exactOptionalPropertyTypes), built by conditional spread.
    ...(evidence === null || evidence === undefined ? {} : { evidenceSummary: String(evidence) }),
    ...(proposal === null || proposal === undefined ? {} : { proposalId: String(proposal) }),
    ...(reverted === null || reverted === undefined ? {} : { revertedByEntryId: String(reverted) }),
  };
};

/** Read the newest `limit` ledger entries, newest-first. */
export const readLedger = (db: Db, limit: number): readonly TuningLedgerEntry[] =>
  db
    .prepare(`SELECT * FROM tuning_ledger ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(limit)
    .map(rowToLedgerEntry);

const UPSERT_MUTED_SQL = `
INSERT INTO muted_topic (topic, scope, created_at, expires_at)
VALUES (?, ?, ?, ?)
ON CONFLICT (topic, scope) DO UPDATE SET
  created_at = excluded.created_at,
  expires_at = excluded.expires_at`;

/** Upsert a per-topic mute. `expiresAt === null` means indefinite. */
export const upsertMutedTopic = (db: Db, mute: MutedTopic): void => {
  db.prepare(UPSERT_MUTED_SQL).run(mute.topic, mute.scope, mute.createdAt, mute.expiresAt);
};

/**
 * Read the mutes that are still active at `nowIso`: those with no expiry, or an expiry strictly
 * after `nowIso`. ISO-8601 strings compare lexicographically in chronological order (UTC `Z`).
 */
export const readActiveMutedTopics = (db: Db, nowIso: string): readonly MutedTopic[] =>
  db
    .prepare(
      `SELECT topic, scope, created_at, expires_at FROM muted_topic
         WHERE expires_at IS NULL OR expires_at > ?
         ORDER BY created_at ASC`,
    )
    .all(nowIso)
    .map((row) => ({
      topic: String(row['topic']),
      scope: String(row['scope']),
      createdAt: String(row['created_at']),
      expiresAt: row['expires_at'] === null ? null : String(row['expires_at']),
    }));
