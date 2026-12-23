/** The content database's own forward-only migration list, run by the shared `migrate()`. */

import type { Migration } from '../migrations/list.js';
import { CONTENT_V1_SQL, CONTENT_V2_SQL, CONTENT_V3_SQL, CONTENT_V4_SQL } from './schema.js';

export const CONTENT_MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.exec(CONTENT_V1_SQL) },
  { version: 2, up: (db) => db.exec(CONTENT_V2_SQL) },
  { version: 3, up: (db) => db.exec(CONTENT_V3_SQL) },
  { version: 4, up: (db) => db.exec(CONTENT_V4_SQL) },
];
