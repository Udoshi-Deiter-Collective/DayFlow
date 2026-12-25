import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SAFETY } from './config.js';
import { createPostgresSafetyStore } from './postgres-safety-store.js';
import type { SafetyStore } from './safety-store.js';

const DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));
const FILE = '008_messenger_contacts.sql';
const SQL = readFileSync(`${DIR}/${FILE}`, 'utf8');
const CODE = SQL.replace(/--.*$/gm, '');

const TABLES = [
  'messaging_profiles',
  'messaging_band_changes',
  'messenger_invites',
  'messenger_contacts',
  'messenger_blocks',
  'messenger_redeem_attempts',
  'messenger_room_jobs',
];
const HELPERS = [
  'messenger_me',
  'messenger_lock_account',
  'messenger_lock_pair',
  'messenger_active_band',
  'messenger_pair_allows',
  'messenger_enqueue_room_job',
  'messenger_end_account_sessions',
];
const PERSON_FUNCTIONS = [
  'messenger_get_profile',
  'messenger_set_profile',
  'messenger_require_review',
  'messenger_create_invite',
  'messenger_list_invites',
  'messenger_revoke_invite',
  'messenger_redeem_invite',
  'messenger_list_contacts',
  'messenger_answer_request',
  'messenger_remove_contact',
  'messenger_block',
  'messenger_unblock',
  'messenger_list_blocks',
];
const RELAY_FUNCTIONS = [
  'messenger_admin_set_age_band',
  'messenger_list_band_reviews',
  'messenger_end_disallowed_sessions',
  'messenger_policy_facts',
  'messenger_claim_room_jobs',
  'messenger_complete_room_job',
  'messenger_reschedule_room_job',
];

const functions = CODE.split('CREATE OR REPLACE FUNCTION ')
  .slice(1)
  .map((text) => ({
    name: text.slice(0, text.indexOf('(')),
    text: text.split('$$;')[0] ?? '',
    args: text.slice(text.indexOf('('), text.indexOf('RETURNS')),
  }));
const textOf = (name: string): string => functions.find((f) => f.name === name)?.text ?? '';
const grants = CODE.slice(CODE.lastIndexOf('DO $$'));
const listed = (name: string): readonly string[] => {
  const list = grants.match(new RegExp(`${name} CONSTANT TEXT\\[\\] := ARRAY\\[([^\\]]*)\\]`))?.[1];
  return [...(list ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1] ?? '');
};
const sorted = (names: readonly string[]): readonly string[] => [...names].sort();

describe(FILE, () => {
  it('is the only migration numbered 008', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('008'))).toEqual([FILE]);
  });

  it('creates the seven tables, each with RLS', () => {
    const created = [...CODE.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    expect(created).toEqual(TABLES);
    const secured = [...CODE.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/g)];
    expect(secured.map((m) => m[1])).toEqual(TABLES);
  });

  it('waits only briefly for the tables it needs to lock, like 007', () => {
    const setting = "SET LOCAL lock_timeout = '5s';";
    expect(CODE.trim().startsWith(setting)).toBe(true);
    expect(readFileSync(`${DIR}/007_messenger.sql`, 'utf8')).toContain(setting);
  });

  it('destroys nothing', () => {
    expect(CODE).not.toMatch(/\bDROP\b|\bTRUNCATE\b/i);
  });

  it('pins the search path of every function, and makes it fail where RLS would hide rows', () => {
    expect(sorted(functions.map((f) => f.name))).toEqual(
      sorted([...HELPERS, ...PERSON_FUNCTIONS, ...RELAY_FUNCTIONS]),
    );
    for (const { text } of functions) {
      expect(text).toMatch(/^SECURITY DEFINER$/m);
      expect(text).toMatch(/^SET search_path = public, pg_temp$/m);
      expect(text).toMatch(/^SET row_security = off$/m);
    }
  });

  it('keeps PUBLIC out, and lets the relay role run everything but the helpers', () => {
    expect(sorted(listed('c_helpers'))).toEqual(sorted(HELPERS));
    expect(sorted(listed('c_relay'))).toEqual(sorted([...PERSON_FUNCTIONS, ...RELAY_FUNCTIONS]));
    expect(grants).toContain('p.proname = ANY(c_helpers || c_relay)');
    expect(grants).toContain("format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature)");
    expect(grants).toMatch(/IF f\.proname = ANY\(c_relay\)[^;]*THEN\s+EXECUTE format\('GRANT /);
  });

  it('grants nothing on a table', () => {
    expect([...CODE.matchAll(/GRANT [^;]*/g)].map((m) => m[0])).toEqual([
      "GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature)",
    ]);
    expect(CODE).not.toMatch(/CREATE POLICY/);
  });

  it('takes the caller from the transaction, never from an argument (D-46)', () => {
    for (const name of PERSON_FUNCTIONS) expect(textOf(name)).toContain('messenger_me()');
    const withAccount = functions.filter((f) => /\bp_account\b/.test(f.args)).map((f) => f.name);
    expect(sorted(withAccount)).toEqual([
      'messenger_active_band',
      'messenger_admin_set_age_band',
      'messenger_end_account_sessions',
      'messenger_lock_account',
    ]);
    // Under another name it would be the same hole.
    for (const name of PERSON_FUNCTIONS) {
      const args = functions.find((f) => f.name === name)?.args;
      expect(args).not.toMatch(/account|person|user|caller|\bp_me\b/i);
    }
  });

  it('never reads the name of the account, which can come from the email address (D-43)', () => {
    const qualified = [...CODE.matchAll(/(\w+)\.display_name/g)].map((m) => m[1]);
    expect(new Set(qualified)).toEqual(new Set(['p']));
    for (const { text } of functions.filter((f) => /\bp\.display_name/.test(f.text))) {
      expect(text).toContain('messaging_profiles p');
      expect(text).not.toMatch(/accounts p\b/);
    }
    // Without a table name it would be ambiguous or the messaging name, unless accounts stand alone.
    for (const { text } of functions) {
      for (const [statement] of text.matchAll(/[^;]*\bFROM accounts\b[^;]*/g)) {
        expect(statement).not.toContain('display_name');
      }
    }
  });

  it('takes the account lock before the pair lock', () => {
    for (const { text } of functions) {
      const [account, pair] = ['messenger_lock_account(', 'messenger_lock_pair('].map((lock) =>
        text.indexOf(`PERFORM ${lock}`),
      );
      if (account !== -1 && pair !== -1) expect(account).toBeLessThan(pair ?? 0);
    }
  });

  it('ends sessions only through the helper that waits for one being opened', () => {
    const deleting = functions.filter((f) => /DELETE FROM matrix_devices/.test(f.text));
    expect(deleting.map((f) => f.name)).toEqual(['messenger_end_account_sessions']);
  });
});

describe('Postgres safety store', () => {
  /** Records what each connection is told, and answers with nothing. */
  const createRecorder = () => {
    const log: { readonly sql: string; readonly values: readonly unknown[] }[] = [];
    const query = async (sql: string, values: readonly unknown[] = []) => {
      log.push({ sql, values });
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: () => {} }) };
    return { log, store: createPostgresSafetyStore(pool as unknown as Pool, DEFAULT_SAFETY) };
  };

  it.each<readonly [string, (store: SafetyStore) => Promise<unknown>]>([
    ['get_profile', (s) => s.getProfile('acct')],
    ['set_profile', (s) => s.setProfile('acct', { ageBand: '18+', displayName: 'A' })],
    ['require_review', (s) => s.requireReview('acct')],
    ['create_invite', (s) => s.createInvite('acct', 'link', 'hmac')],
    ['list_invites', (s) => s.listInvites('acct')],
    ['revoke_invite', (s) => s.revokeInvite('acct', 'id')],
    ['redeem_invite', (s) => s.redeemInvite('acct', 'hmac')],
    ['list_contacts', (s) => s.listContacts('acct')],
    ['answer_request', (s) => s.answerRequest('acct', 'id', true)],
    ['remove_contact', (s) => s.removeContact('acct', 'id')],
    ['block', (s) => s.block('acct', { contactId: 'id' })],
    ['unblock', (s) => s.unblock('acct', 'id')],
    ['list_blocks', (s) => s.listBlocks('acct')],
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

  it('refuses facts that lack a part', async () => {
    const answer = { people: [], contacts: [], blocks: [], leaving: [] };
    const poolWith = (result: unknown) =>
      ({ query: async () => ({ rows: [{ result }] }) }) as unknown as Pool;
    const read = (result: unknown) =>
      createPostgresSafetyStore(poolWith(result), DEFAULT_SAFETY).policyFacts(['a']);
    await expect(read(answer)).rejects.toThrow();
    await expect(read(null)).rejects.toThrow();
    await expect(read({ ...answer, deleted: ['a'] })).resolves.toEqual({
      ...answer,
      deleted: ['a'],
    });
  });
});
