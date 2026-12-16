// WR-09: the registry SQL guard must actually guard. Every statement registry.ts really issues
// must pass; the attack shapes the old substring check waved through must be refused.

import { describe, expect, it } from 'vitest';
import { assertSourceSql } from './source-sql-guard.js';

/** The exact statements registry.ts issues today — the allowlist's reason to exist. */
const REGISTRY_STATEMENTS = [
  'SELECT config_json FROM source WHERE id = ?',
  'SELECT id, connector, config_json, cadence_seconds, rate_budget, status, etag, last_modified, created_at FROM source ORDER BY created_at ASC, id ASC',
  'INSERT INTO source (id, connector, config_json, cadence_seconds, rate_budget, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  'UPDATE source SET config_json = ? WHERE id = ?',
  'UPDATE source SET status = ? WHERE id = ?',
  'UPDATE source SET etag = ?, last_modified = ?, status = ? WHERE id = ?',
  'DELETE FROM source WHERE id = ?',
];

describe('assertSourceSql (WR-09)', () => {
  it('accepts every statement the registry actually issues', () => {
    for (const sql of REGISTRY_STATEMENTS) {
      expect(() => assertSourceSql(sql), sql).not.toThrow();
    }
  });

  it('refuses DML on other tables even when the word "source" appears in it', () => {
    expect(() => assertSourceSql(`DELETE FROM signal WHERE 'source'='source'`)).toThrow();
    expect(() => assertSourceSql(`UPDATE signal SET stream_key = 'source'`)).toThrow();
    expect(() => assertSourceSql(`SELECT * FROM signal WHERE stream_key = 'source'`)).toThrow();
  });

  it('refuses multi-statement strings (sqlite-wasm exec runs them ALL)', () => {
    expect(() => assertSourceSql('UPDATE source SET status = ?; DROP TABLE signal')).toThrow(
      /single statement/,
    );
    expect(() => assertSourceSql('SELECT id FROM source; DELETE FROM signal')).toThrow(
      /single statement/,
    );
  });

  it('refuses DDL and WHERE-less deletes', () => {
    expect(() => assertSourceSql('DROP TABLE source')).toThrow();
    expect(() => assertSourceSql('ALTER TABLE source ADD COLUMN x TEXT')).toThrow();
    expect(() => assertSourceSql('DELETE FROM source')).toThrow();
  });

  it('refuses comma-joins and lookalike tables in the SELECT shape', () => {
    expect(() => assertSourceSql('SELECT * FROM source, signal')).toThrow();
    expect(() => assertSourceSql('SELECT * FROM source_shadow')).toThrow();
  });
});
