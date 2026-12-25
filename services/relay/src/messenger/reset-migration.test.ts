import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { createPostgresResetStore } from './postgres-reset-store.js';
import type { ResetStore } from './reset-store.js';

const DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));

interface Expected {
  readonly file: string;
  readonly tables: readonly string[];
  /** Called by other functions only. */
  readonly helpers: readonly string[];
  /** Take the caller from the transaction. */
  readonly personFunctions: readonly string[];
  /** Called by the relay itself, for no person or for one that Synapse names. */
  readonly relayFunctions: readonly string[];
}

const MIGRATIONS: readonly Expected[] = [
  {
    file: '010_messenger_identity_reset.sql',
    tables: ['messenger_reset_permissions'],
    helpers: ['messenger_epoch_ms'],
    personFunctions: [
      'messenger_factor_facts',
      'messenger_grant_reset_permission',
      'messenger_tie_reset_permission',
      'messenger_void_reset_permission',
    ],
    relayFunctions: [],
  },
];

const sorted = (names: readonly string[]): readonly string[] => [...names].sort();

describe.each(MIGRATIONS)('$file', ({ file, tables, helpers, personFunctions, relayFunctions }) => {
  const code = readFileSync(`${DIR}/${file}`, 'utf8').replace(/--.*$/gm, '');
  const functions = code
    .split('CREATE OR REPLACE FUNCTION ')
    .slice(1)
    .map((text) => ({
      name: text.slice(0, text.indexOf('(')),
      text: text.split('$$;')[0] ?? '',
      args: text.slice(text.indexOf('('), text.indexOf('RETURNS')),
    }));
  const grants = code.slice(code.lastIndexOf('DO $$'));
  const listed = (name: string): readonly string[] => {
    const list = grants.match(new RegExp(`${name} CONSTANT TEXT\\[\\] := ARRAY\\[([^\\]]*)\\]`));
    return [...(list?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1] ?? '');
  };

  it('is the only migration with its number', () => {
    const number = file.slice(0, 3);
    expect(readdirSync(DIR).filter((f) => f.startsWith(number))).toEqual([file]);
  });

  it('creates its tables with RLS, without a policy and without a grant', () => {
    const created = [...code.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    expect(created).toEqual(tables);
    const secured = [...code.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/g)];
    expect(secured.map((m) => m[1])).toEqual(tables);
    expect(code).not.toMatch(/CREATE POLICY/);
    expect([...code.matchAll(/GRANT [^;]*/g)].map((m) => m[0])).toEqual([
      "GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature)",
    ]);
  });

  it('waits only briefly for the tables it needs to lock, and destroys nothing', () => {
    expect(code.trim().startsWith("SET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(code).not.toMatch(/\bDROP\b|\bTRUNCATE\b/i);
  });

  it('pins the search path of every function, and makes it fail where RLS would hide rows', () => {
    expect(sorted(functions.map((f) => f.name))).toEqual(
      sorted([...helpers, ...personFunctions, ...relayFunctions]),
    );
    for (const { text } of functions) {
      expect(text).toMatch(/^SECURITY DEFINER$/m);
      expect(text).toMatch(/^SET search_path = public, pg_temp$/m);
      expect(text).toMatch(/^SET row_security = off$/m);
    }
  });

  it('keeps PUBLIC out, and lets the relay role run everything but the helpers', () => {
    expect(sorted(listed('c_helpers'))).toEqual(sorted(helpers));
    expect(sorted(listed('c_relay'))).toEqual(sorted([...personFunctions, ...relayFunctions]));
    expect(grants).toContain('p.proname = ANY(c_helpers || c_relay)');
    expect(grants).toContain("format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature)");
    expect(grants).toMatch(/IF f\.proname = ANY\(c_relay\)[^;]*THEN\s+EXECUTE format\('GRANT /);
  });

  it('takes the caller from the transaction, never from an argument', () => {
    for (const { name, text, args } of functions.filter((f) => personFunctions.includes(f.name))) {
      expect(text, name).toContain('messenger_me()');
      expect(args, name).not.toMatch(/account|person|user|caller|\bp_me\b/i);
    }
  });

  it('takes the lock of the account before it changes a row', () => {
    for (const { name, text } of functions.filter((f) =>
      /\b(UPDATE|INSERT|DELETE)\b/.test(f.text),
    )) {
      const lock = text.indexOf('PERFORM messenger_lock_account(');
      const change = text.search(/\b(UPDATE|INSERT INTO|DELETE FROM)\b/);
      expect(lock, name).toBeGreaterThan(-1);
      expect(lock, name).toBeLessThan(change);
    }
  });
});

describe('Postgres reset store', () => {
  /** Records what each connection is told, and answers with nothing. */
  const createRecorder = () => {
    const log: { readonly sql: string; readonly values: readonly unknown[] }[] = [];
    const query = async (sql: string, values: readonly unknown[] = []) => {
      log.push({ sql, values });
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: () => {} }) };
    return { log, store: createPostgresResetStore(pool as unknown as Pool) };
  };
  const KEY = 'A'.repeat(43);

  it.each<readonly [string, (store: ResetStore) => Promise<unknown>]>([
    ['factor_facts', (s) => s.readFacts('acct', 'fam')],
    [
      'grant_reset_permission',
      (s) => s.grantPermission('acct', { id: 'id', deviceId: 'dev', method: 'totp' }),
    ],
    [
      'tie_reset_permission',
      (s) => s.tiePermission('acct', { permissionId: 'id', deviceId: 'dev', masterKey: KEY }),
    ],
    ['void_reset_permission', (s) => s.voidPermission('acct', 'id')],
  ])('runs %s as the account, in a transaction of its own', async (name, run) => {
    const { log, store } = createRecorder();
    await run(store);
    expect(log.map(({ sql }) => sql.split(/[\s(]/)[0])).toEqual([
      'BEGIN',
      'SELECT',
      'SELECT',
      'COMMIT',
    ]);
    expect(log[1]).toEqual({
      sql: "SELECT set_config('app.current_account_id', $1, true)",
      values: ['acct'],
    });
    expect(log[2]?.sql).toContain(`messenger_${name}(`);
    expect(log[2]?.values).not.toContain('acct');
  });

  it('refuses facts that lack a part or hold a strange one', async () => {
    const facts = {
      now: 5,
      sessionStartedAt: 1,
      passkeys: [{ id: 'a', createdAt: 2 }],
      totpVerifiedAt: null,
      emailSince: 0,
      lostFactors: [{ method: 'totp', at: 3 }],
    };
    const read = (result: unknown) => {
      const query = async () => ({ rows: [{ result }] });
      const pool = { connect: async () => ({ query, release: () => {} }) };
      return createPostgresResetStore(pool as unknown as Pool).readFacts('acct', 'fam');
    };
    await expect(read(facts)).resolves.toEqual(facts);
    await expect(read(null)).resolves.toBeNull();
    await expect(read({ ...facts, lostFactors: undefined })).rejects.toThrow();
    await expect(read({ ...facts, totpVerifiedAt: '2026-01-01' })).rejects.toThrow();
    await expect(read({ ...facts, lostFactors: [{ method: 'email', at: 3 }] })).rejects.toThrow();
  });
});
