/**
 * The ordered, forward-only migration set. Each migration's `up` applies its version's DDL inside a
 * transaction the runner owns (§13.8: forward-only, versioned, idempotent). Adding a feature means
 * appending a migration — never editing a shipped one.
 */

import type { Db } from '../db.js';
import { V1_SQL } from '../schema/v1.js';
import { V2_SQL } from '../schema/v2.js';
import { V3_SQL } from '../schema/v3.js';
import { V4_SQL } from '../schema/v4.js';

/** One forward-only migration. `up` runs inside a `BEGIN`/`COMMIT` the runner controls. */
export interface Migration {
  readonly version: number;
  readonly up: (db: Db) => void;
}

/**
 * v1: the PRD §14.1 store (source, signal + its indexes, metric_sample, baseline).
 * v2: `signal.ttl_seconds` so the envelope round-trips with full fidelity (WR-10, D-11).
 * v3: the six additive user-tuning tables (TUNE-01): tuning_profile, tuning_ledger (append-only),
 *     tuning_proposal, muted_topic, action_recipe, attention_session.
 * v4: the board control-surface tables (BOARD-05/06): board_action_ledger (append-only, scoped),
 *     interaction_event (affinity F term), app_kv (scoped one-shot flags).
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (db: Db): void => {
      db.exec(V1_SQL);
    },
  },
  {
    version: 2,
    up: (db: Db): void => {
      db.exec(V2_SQL);
    },
  },
  {
    version: 3,
    up: (db: Db): void => {
      db.exec(V3_SQL);
    },
  },
  {
    version: 4,
    up: (db: Db): void => {
      db.exec(V4_SQL);
    },
  },
];
