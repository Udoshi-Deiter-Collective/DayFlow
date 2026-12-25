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
  /** Work on rows of many accounts, each row locked by itself. */
  readonly queueFunctions: readonly string[];
  /** Helpers that change rows for a caller that holds the lock of the account already. */
  readonly lockedByCaller?: readonly string[];
  /** What the file removes: only functions and triggers that it makes anew, never data. */
  readonly drops?: readonly string[];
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
    queueFunctions: [],
  },
  {
    file: '011_messenger_restart_marks.sql',
    tables: ['messenger_restart_marks', 'messenger_restart_answers', 'messenger_security_notices'],
    helpers: ['messenger_lock_tied_permission'],
    personFunctions: ['messenger_restart_mark', 'messenger_answer_restart_mark'],
    relayFunctions: [
      'messenger_use_reset_permission',
      'messenger_report_reset_outcome',
      'messenger_claim_security_notices',
      'messenger_finish_security_notice',
    ],
    queueFunctions: ['messenger_claim_security_notices', 'messenger_finish_security_notice'],
  },
  {
    file: '012_messenger_reset_waits.sql',
    tables: ['messenger_reset_waits', 'messenger_reset_first_setup_refusals'],
    helpers: [
      'messenger_factors_changed',
      'messenger_account_stopped',
      'messenger_wait_usable_until',
      'messenger_end_reset_wait',
      'messenger_settle_reset_waits',
      'messenger_device_may_act',
      'messenger_reset_wait_json',
      'messenger_forget_first_setup_refusals',
    ],
    personFunctions: [
      'messenger_reset_wait_overview',
      'messenger_create_reset_wait',
      'messenger_begin_reset_wait',
      'messenger_drop_reset_wait',
      'messenger_reset_wait_shown',
      'messenger_grant_reset_permission',
    ],
    // Stopping also works with the token of the email, which names no account.
    relayFunctions: ['messenger_stop_reset_wait', 'messenger_use_reset_permission'],
    queueFunctions: [],
    lockedByCaller: [
      'messenger_end_reset_wait',
      'messenger_settle_reset_waits',
      'messenger_forget_first_setup_refusals',
    ],
    // The two functions get more arguments. Their old forms must go: they know nothing of a wait.
    drops: [
      'DROP FUNCTION IF EXISTS messenger_grant_reset_permission(TEXT, TEXT, TEXT)',
      'DROP FUNCTION IF EXISTS messenger_use_reset_permission(TEXT, TEXT, TEXT)',
      'DROP TRIGGER IF EXISTS messenger_reset_permissions_replaced ON messenger_reset_permissions',
    ],
  },
];

const sorted = (names: readonly string[]): readonly string[] => [...names].sort();

describe.each(MIGRATIONS)('$file', (expected) => {
  const { file, tables, helpers, personFunctions, relayFunctions, queueFunctions } = expected;
  const { lockedByCaller = [], drops = [] } = expected;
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
    expect(code).not.toMatch(/\bTRUNCATE\b|\bDROP\s+(TABLE|COLUMN|SCHEMA|INDEX)\b/i);
    expect([...code.matchAll(/\bDROP\b[^;]*/gi)].map((m) => m[0])).toEqual(drops);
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
    // A helper whose caller holds the lock is no function of the relay role.
    for (const name of lockedByCaller) expect(helpers, name).toContain(name);
    const changing = functions.filter(
      (f) =>
        /\b(UPDATE|INSERT|DELETE)\b/.test(f.text) &&
        !queueFunctions.includes(f.name) &&
        !lockedByCaller.includes(f.name),
    );
    expect(changing.length).toBeGreaterThan(0);
    for (const { name, text } of changing) {
      // Directly, or through the helper that finds the permission of a person and a key.
      const lock = text.search(
        /PERFORM messenger_lock_account\(|:= messenger_lock_tied_permission\(/,
      );
      const change = text.search(/\b(UPDATE|INSERT INTO|DELETE FROM)\b/);
      expect(lock, name).toBeGreaterThan(-1);
      expect(lock, name).toBeLessThan(change);
    }
    for (const { name, text } of functions.filter((f) => queueFunctions.includes(f.name))) {
      expect(text, name).toMatch(/FOR UPDATE SKIP LOCKED|WHERE id = p_id AND sent_at IS NULL/);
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
    ['reset_wait_overview', (s) => s.readWaits('acct', 'dev').catch(() => null)],
    [
      'create_reset_wait',
      (s) =>
        s
          .createWait('acct', {
            id: 'id',
            deviceId: 'dev',
            method: 'email',
            lost: [],
            steps: 1,
            previousId: null,
            tokenHash: 'hash',
          })
          .catch(() => null),
    ],
    ['begin_reset_wait', (s) => s.beginWait('acct', 'id').catch(() => null)],
    ['drop_reset_wait', (s) => s.dropWait('acct', 'id')],
    [
      'stop_reset_wait',
      (s) => s.stopWait({ accountId: 'acct', deviceId: 'dev', waitId: 'id' }).catch(() => null),
    ],
    ['reset_wait_shown', (s) => s.markWaitShown('acct', { waitId: 'id', deviceId: 'dev' })],
    ['restart_mark', (s) => s.readMark('acct', 'dev')],
    [
      'answer_restart_mark',
      (s) => s.answerMark('acct', { deviceId: 'dev', markId: 'mark', answer: 'me' }),
    ],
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

  it("asks Synapse's questions for no account, in one statement each", async () => {
    const { log, store } = createRecorder();
    await store.usePermission({ localpart: 'u1', masterKey: KEY });
    await store.reportOutcome({ localpart: 'u1', masterKey: KEY, outcome: 'refused' });
    await store.claimNotices(5);
    await store.finishNotice('id', 'unknown');
    expect(log.map(({ sql }) => sql.match(/messenger_\w+/)?.[0])).toEqual([
      'messenger_use_reset_permission',
      'messenger_report_reset_outcome',
      'messenger_claim_security_notices',
      'messenger_finish_security_notice',
    ]);
    expect(log[0]?.values.slice(0, 2)).toEqual(['u1', KEY]);
    expect(log[1]?.values.slice(0, 3)).toEqual(['u1', KEY, 'refused']);
    // Each audit entry gets an ID of its own.
    expect(log[0]?.values[2]).not.toBe(log[1]?.values[3]);
    expect(JSON.stringify(log)).not.toContain('app.current_account_id');
  });

  it('refuses a mark that lacks a part or holds a strange one', async () => {
    const mark = {
      markId: 'm',
      at: 1_800_000_000_000,
      deviceId: null,
      byThisDevice: false,
      approvedBefore: true,
      answer: null,
    };
    const read = (result: unknown) => {
      const query = async () => ({ rows: [{ result }] });
      const pool = { connect: async () => ({ query, release: () => {} }) };
      return createPostgresResetStore(pool as unknown as Pool).readMark('acct', 'dev');
    };
    await expect(read(mark)).resolves.toEqual({ ...mark, at: '2027-01-15T08:00:00.000Z' });
    await expect(read(null)).resolves.toBeNull();
    await expect(read({ ...mark, answer: 'perhaps' })).rejects.toThrow();
    await expect(read({ ...mark, approvedBefore: undefined })).rejects.toThrow();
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
