/**
 * The ordered, forward-only migration set. Each migration's `up` applies its version's DDL inside a
 * transaction the runner owns (§13.8: forward-only, versioned, idempotent). Adding a feature means
 * appending a migration — never editing a shipped one.
 */

import type { Db } from '../db.js';
import { V1_SQL } from '../schema/v1.js';
import { V2_SQL } from '../schema/v2.js';

/** One forward-only migration. `up` runs inside a `BEGIN`/`COMMIT` the runner controls. */
export interface Migration {
  readonly version: number;
  readonly up: (db: Db) => void;
}

/**
 * v1: the PRD §14.1 store (source, signal + its indexes, metric_sample, baseline).
 * v2: `signal.ttl_seconds` so the envelope round-trips with full fidelity (WR-10, D-11).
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
];
