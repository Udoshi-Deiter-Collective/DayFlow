/**
 * The DB worker's guard for the raw-SQL registry path (`source-exec` / `source-query`), confining
 * it to single statements on the `source` table (WR-09).
 *
 * The caller is same-origin code, so this is DEFENCE-IN-DEPTH rather than a trust boundary — but a
 * substring check (`/\bsource\b/`) was a defence that did not defend: `DELETE FROM signal WHERE
 * 'source'='source'` passed it, and sqlite-wasm's `exec` runs EVERY statement in a multi-statement
 * string, so `UPDATE source ...; DROP TABLE signal` passed too. This guard instead:
 *
 *   1. rejects any statement containing `;` — one message, one statement (sqlite-wasm `exec`
 *      would otherwise run them all);
 *   2. allowlists the exact statement shapes the registry issues (registry.ts is the only caller):
 *      a SELECT reading `FROM source` (optionally WHERE/ORDER BY), `INSERT INTO source (...)`,
 *      `UPDATE source SET ...`, and `DELETE FROM source WHERE ...` (a WHERE-less delete is refused).
 *
 * A new registry statement shape must be added HERE deliberately — that is the point.
 */

const ALLOWED_SOURCE_SQL: readonly RegExp[] = [
  // Read-only projection over the source table; the FROM target is anchored so `source, signal`
  // comma-joins and `source_other` tables are refused.
  /^SELECT [\w\s,*]+ FROM source(\s+(WHERE|ORDER BY)\b[^;]*)?$/i,
  /^INSERT INTO source\s*\(/i,
  /^UPDATE source SET\b/i,
  /^DELETE FROM source WHERE\b/i,
];

/** Throw unless `sql` is a single allowlisted statement on the `source` table (WR-09). */
export const assertSourceSql = (sql: string): void => {
  const statement = sql.trim();
  if (statement.includes(';')) {
    throw new Error('registry SQL must be a single statement (no ";")');
  }
  if (!ALLOWED_SOURCE_SQL.some((shape) => shape.test(statement))) {
    throw new Error('registry SQL must be one of the allowlisted source-table statements');
  }
};
