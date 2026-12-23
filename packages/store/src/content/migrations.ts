/** The content database's own forward-only migration list, run by the shared `migrate()`. */

import type { Migration } from '../migrations/list.js';
import { CONTENT_V1_SQL } from './schema.js';

export const CONTENT_MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.exec(CONTENT_V1_SQL) },
];
